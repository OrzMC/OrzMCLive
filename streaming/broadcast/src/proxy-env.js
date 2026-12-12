export const PROXY_ENV_KEYS = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'all_proxy'];

/**
 * ffmpeg honours HTTPS_PROXY through its `httpproxy` protocol, but for RTMPS that path breaks:
 * the tunnel drops after a few KB ("Stream ends prematurely" + "TLS session was invalidated"),
 * which looks like a stalled push rather than a network error.
 *
 * When the host uses a transparent proxy (Clash TUN), ffmpeg must NOT see the proxy variables so
 * its traffic follows the system route. Set ORZMC_FFMPEG_KEEP_PROXY=1 to keep them (for setups
 * where only an explicit proxy works).
 */
export function ffmpegEnv(baseEnv = process.env, { keepProxy = false } = {}) {
  const env = { ...baseEnv };
  if (keepProxy) return env;
  for (const key of PROXY_ENV_KEYS) delete env[key];
  return env;
}
