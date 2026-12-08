import { createHash } from 'node:crypto';

/**
 * obs-websocket 5.x authentication:
 *   secret = base64(sha256(password + salt))
 *   auth   = base64(sha256(secret + challenge))
 *
 * Verified against the protocol description; the real handshake is exercised in
 * streaming/probe/test/probe.integration.test.js through a mock server, and against a
 * real OBS instance by the manual L2 procedure in streaming/README.md.
 */
export function obsAuthentication(password, salt, challenge) {
  const secret = createHash('sha256').update(String(password) + String(salt), 'utf8').digest('base64');
  return createHash('sha256').update(secret + String(challenge), 'utf8').digest('base64');
}
