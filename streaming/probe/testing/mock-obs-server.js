import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { obsAuthentication } from '../src/obs-auth.js';

const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Minimal obs-websocket 5.x stand-in used by the integration test. It implements just enough of
 * RFC 6455 (unmasked server frames, masked client frames, single-frame messages) to exercise the
 * real client handshake and request/response path without an OBS installation.
 */
export function startMockObsServer({ password = null, responses = {} } = {}) {
  const salt = randomBytes(8).toString('base64');
  const challenge = randomBytes(16).toString('base64');
  const requests = [];
  const callCounts = new Map();

  const server = createServer((request, response) => {
    response.writeHead(426, { 'content-type': 'text/plain' });
    response.end('WebSocket only');
  });

  server.on('upgrade', (request, socket) => {
    socket.on('error', () => {
      // client aborted (for example a SIGTERM'd probe); ignore test-side resets
    });
    const key = request.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    const send = (payload) => socket.write(encodeTextFrame(JSON.stringify(payload)));
    const sendClose = (code) => socket.end(encodeCloseFrame(code));

    send({
      op: 0,
      d: {
        obsWebSocketVersion: '5.5.2-mock',
        rpcVersion: 1,
        ...(password ? { authentication: { challenge, salt } } : {}),
      },
    });

    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const frame = decodeFrame(buffer);
        if (!frame) return;
        buffer = buffer.subarray(frame.length);
        if (frame.opcode === 8) {
          socket.end();
          return;
        }
        if (frame.opcode !== 1) continue;
        let payload;
        try {
          payload = JSON.parse(frame.payload.toString('utf8'));
        } catch {
          continue;
        }
        handle(payload, send, sendClose);
      }
    });

    const handle = (payload, reply, close) => {
      if (payload.op === 1) {
        const identify = payload.d ?? {};
        if (password) {
          const expected = obsAuthentication(password, salt, challenge);
          if (identify.authentication !== expected) {
            close(4009);
            return;
          }
        }
        reply({ op: 2, d: { negotiatedRpcVersion: 1 } });
        return;
      }
      if (payload.op === 6) {
        const { requestType, requestId, requestData } = payload.d ?? {};
        requests.push({ requestType, requestData });
        const handler = responses[requestType];
        const callIndex = callCounts.get(requestType) ?? 0;
        callCounts.set(requestType, callIndex + 1);
        const data = typeof handler === 'function' ? handler({ index: callIndex, requestData }) : handler;
        if (!data) {
          reply({
            op: 7,
            d: { requestType, requestId, requestStatus: { result: false, code: 204, comment: 'no mock response' } },
          });
          return;
        }
        reply({ op: 7, d: { requestType, requestId, requestStatus: { result: true, code: 100 }, responseData: data } });
      }
    };
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `ws://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function encodeTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const { header, headerLength } = encodeHeader(0x1, payload.length);
  return Buffer.concat([header.subarray(0, headerLength), payload]);
}

function encodeCloseFrame(code) {
  const payload = Buffer.alloc(2);
  payload.writeUInt16BE(code, 0);
  const { header, headerLength } = encodeHeader(0x8, payload.length);
  return Buffer.concat([header.subarray(0, headerLength), payload]);
}

function encodeHeader(opcode, length) {
  const header = Buffer.alloc(10);
  header[0] = 0x80 | opcode;
  if (length < 126) {
    header[1] = length;
    return { header, headerLength: 2 };
  }
  if (length < 65536) {
    header[1] = 126;
    header.writeUInt16BE(length, 2);
    return { header, headerLength: 4 };
  }
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(length), 2);
  return { header, headerLength: 10 };
}

function decodeFrame(buffer) {
  if (buffer.length < 2) return null;
  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < offset + 2) return null;
    length = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    if (buffer.length < offset + 8) return null;
    length = Number(buffer.readBigUInt64BE(offset));
    offset += 8;
  }
  const maskLength = masked ? 4 : 0;
  if (buffer.length < offset + maskLength + length) return null;
  let payload = buffer.subarray(offset + maskLength, offset + maskLength + length);
  if (masked) {
    const mask = buffer.subarray(offset, offset + maskLength);
    payload = Buffer.from(payload.map((byte, index) => byte ^ mask[index % 4]));
  }
  return { opcode, payload, length: offset + maskLength + length };
}
