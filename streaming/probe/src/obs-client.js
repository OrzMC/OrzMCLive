import { obsAuthentication } from './obs-auth.js';

export class ObsAuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ObsAuthError';
  }
}

export class ObsProtocolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ObsProtocolError';
  }
}

const OP = {
  HELLO: 0,
  IDENTIFY: 1,
  IDENTIFIED: 2,
  EVENT: 5,
  REQUEST: 6,
  REQUEST_RESPONSE: 7,
};

/**
 * Minimal obs-websocket 5.x client: Hello -> Identify -> Identified, then request/response.
 * Read-only by design: callers can only send the request types they ask for.
 */
export async function connect({
  url = process.env.OBS_WEBSOCKET_URL ?? 'ws://127.0.0.1:4455',
  password = process.env.OBS_WEBSOCKET_PASSWORD,
  timeoutMs = 5000,
  WebSocketImpl = globalThis.WebSocket,
} = {}) {
  if (typeof WebSocketImpl !== 'function') {
    throw new ObsProtocolError('This runtime has no WebSocket implementation (Node 22+ is required).');
  }

  const socket = new WebSocketImpl(url);
  const pending = new Map();
  let nextRequestId = 1;
  let identified = false;

  const failAll = (error) => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    pending.clear();
  };

  const request = (requestType, requestData = {}) => new Promise((resolve, reject) => {
    if (!identified) {
      reject(new ObsProtocolError('Not identified yet; cannot send ' + requestType));
      return;
    }
    const requestId = String(nextRequestId++);
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new ObsProtocolError(`Request ${requestType} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    pending.set(requestId, { resolve, reject, timer, requestType });
    socket.send(JSON.stringify({ op: OP.REQUEST, d: { requestType, requestId, requestData } }));
  });

  const closed = new Promise((resolve) => {
    socket.addEventListener('close', (event) => {
      const error = new ObsProtocolError(`obs-websocket closed (code=${event.code}${event.reason ? ', ' + event.reason : ''})`);
      failAll(error);
      resolve({ code: event.code, reason: event.reason });
    });
  });

  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ObsProtocolError(`Handshake timed out after ${timeoutMs}ms`));
      socket.close();
    }, timeoutMs);

    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new ObsProtocolError('WebSocket error during handshake'));
    });

    socket.addEventListener('message', (event) => {
      let payload;
      try {
        payload = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
      } catch {
        return;
      }

      if (payload.op === OP.HELLO) {
        const authentication = payload.d?.authentication;
        const identify = { rpcVersion: 1 };
        if (authentication) {
          if (!password) {
            clearTimeout(timer);
            socket.close();
            reject(new ObsAuthError('OBS WebSocket requires a password; set OBS_WEBSOCKET_PASSWORD.'));
            return;
          }
          identify.authentication = obsAuthentication(password, authentication.salt, authentication.challenge);
        }
        socket.send(JSON.stringify({ op: OP.IDENTIFY, d: identify }));
        return;
      }

      if (payload.op === OP.IDENTIFIED) {
        identified = true;
        clearTimeout(timer);
        resolve({ negotiatedRpcVersion: payload.d?.negotiatedRpcVersion ?? null });
        return;
      }

      if (payload.op === OP.REQUEST_RESPONSE) {
        const { requestId, requestType, requestStatus, responseData } = payload.d ?? {};
        const entry = pending.get(requestId);
        if (!entry) return;
        pending.delete(requestId);
        clearTimeout(entry.timer);
        if (requestStatus?.result === true) entry.resolve(responseData ?? {});
        else entry.reject(new ObsProtocolError(`${requestType ?? entry.requestType} failed: code=${requestStatus?.code} ${requestStatus?.comment ?? ''}`.trim()));
      }
    });
  });

  try {
    const handshake = await ready;
    return {
      handshake,
      request,
      close: () => socket.close(),
      closed,
      socket,
    };
  } catch (error) {
    try {
      socket.close();
    } catch {
      // ignore
    }
    throw error;
  }
}
