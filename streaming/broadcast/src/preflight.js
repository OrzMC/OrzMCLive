import net from 'node:net';

/**
 * Cheap reachability check before creating a broadcast. A blocked egress (common on networks that
 * cannot reach YouTube directly) otherwise shows up only as a stalled ffmpeg session after the
 * stream and broadcast have already been created, wasting time and quota.
 *
 * TCP-only: success does not prove the platform accepts the key, and failure is a strong signal
 * that the network path is missing (proxy/TUN/route).
 */
export function checkTcpReachable({ host, port = 443, timeoutMs = 6000, connect } = {}) {
  const connector = connect ?? ((h, p) => net.connect({ host: h, port: p }));
  return new Promise((resolvePromise) => {
    let settled = false;
    const socket = connector(host, port);
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { socket.destroy?.(); } catch { /* ignore */ }
      resolvePromise(result);
    };
    socket.once('connect', () => finish({ ok: true, host, port }));
    socket.once('timeout', () => finish({ ok: false, host, port, error: 'timeout' }));
    socket.once('error', (error) => finish({ ok: false, host, port, error: error?.code ?? error?.message ?? 'error' }));
    socket.setTimeout?.(timeoutMs);
  });
}

export function hintForBlockedIngest(host) {
  return [
    `无法直连 ${host}：ffmpeg 不会使用系统/浏览器代理，RTMPS 也不支持 HTTP 代理。`,
    '可选方案：',
    '  1) 让代理软件启用 TUN / 透明代理（ffmpeg 流量同样走代理）；',
    '  2) 本地端口转发到平台入口后推 127.0.0.1；',
    '  3) 在没有该限制的机器上运行（CI runner 已验证可用）；',
    '  4) 确认防火墙/出网策略允许 443 出站。',
  ].join('\n');
}
