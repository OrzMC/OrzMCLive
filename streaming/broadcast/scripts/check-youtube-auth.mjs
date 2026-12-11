#!/usr/bin/env node
/**
 * Verifies the YouTube OAuth credentials without creating or pushing anything.
 * Calls liveBroadcasts.list (1 quota unit) and prints the visible broadcasts.
 *
 * Usage:
 *   YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... YOUTUBE_REFRESH_TOKEN=... \
 *     node scripts/check-youtube-auth.mjs
 *
 * Behind a proxy (Node's fetch does not read the system proxy by default):
 *   NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7890 node scripts/check-youtube-auth.mjs
 */
import { createYouTubeLiveApi } from '../src/youtube-live.js';

const credentials = {
  clientId: process.env.YOUTUBE_CLIENT_ID,
  clientSecret: process.env.YOUTUBE_CLIENT_SECRET,
  refreshToken: process.env.YOUTUBE_REFRESH_TOKEN,
};

const missing = [];
if (!credentials.clientId) missing.push('YOUTUBE_CLIENT_ID');
if (!credentials.clientSecret) missing.push('YOUTUBE_CLIENT_SECRET');
if (!credentials.refreshToken) missing.push('YOUTUBE_REFRESH_TOKEN');
if (missing.length > 0) {
  console.error(`Missing environment variables: ${missing.join(', ')}`);
  console.error('Generate them with: node scripts/authorize-youtube.mjs');
  process.exit(2);
}

console.log(`Proxy: ${process.env.HTTPS_PROXY ?? process.env.https_proxy ?? '(none)'}  NODE_USE_ENV_PROXY=${process.env.NODE_USE_ENV_PROXY ?? '0'}`);

try {
  const api = createYouTubeLiveApi(credentials);
  const broadcasts = await api.listBroadcasts({ broadcastStatus: 'all' });
  console.log(`OAuth OK. Visible broadcasts: ${broadcasts.length}`);
  for (const broadcast of broadcasts.slice(0, 10)) {
    console.log(`  ${broadcast.lifeCycleStatus ?? '?'}\t${broadcast.privacyStatus ?? '?'}\t${broadcast.id}\t${broadcast.title ?? ''}`);
  }
  if (broadcasts.length === 0) {
    console.log('  (none - this is normal for a channel that has never streamed via API)');
  }
} catch (error) {
  const message = String(error?.message ?? error);
  console.error(`Credential check failed: ${message}`);
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(message) || /fetch failed/i.test(String(error?.cause?.code ?? ''))) {
    console.error('This looks like a network problem, not a credential problem.');
    console.error('Retry with your proxy: NODE_USE_ENV_PROXY=1 HTTPS_PROXY=<proxy> node scripts/check-youtube-auth.mjs');
  }
  if (/invalid_grant/i.test(message)) {
    console.error('The refresh token is expired or revoked. Testing-mode OAuth apps expire after 7 days.');
    console.error('Re-run scripts/authorize-youtube.mjs and update YOUTUBE_REFRESH_TOKEN.');
  }
  process.exit(3);
}
