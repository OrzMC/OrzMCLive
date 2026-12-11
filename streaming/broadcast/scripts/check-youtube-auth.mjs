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
import { spawnSync } from 'node:child_process';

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

const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy;
console.log(`Proxy: ${proxy ?? '(none)'}  NODE_USE_ENV_PROXY=${process.env.NODE_USE_ENV_PROXY ?? '0'}`);

function curlJson(args) {
  const result = spawnSync('curl', ['-sS', '--max-time', '60', ...args], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`curl exited with ${result.status}: ${(result.stderr ?? '').trim().split('\n').slice(-1)[0] ?? ''}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error('curl returned non-JSON output');
  }
}

/** Used when a proxy is configured: Node's fetch ignores the environment proxy. */
function checkViaCurl() {
  const params = [
    '--proxy', proxy,
    '-X', 'POST', 'https://oauth2.googleapis.com/token',
    '--data-urlencode', 'client_id=' + credentials.clientId,
    '--data-urlencode', 'client_secret=' + credentials.clientSecret,
    '--data-urlencode', 'refresh_token=' + credentials.refreshToken,
    '--data-urlencode', 'grant_type=refresh_token',
  ];
  const token = curlJson(params);
  if (token.error) throw new Error(`OAuth refresh failed: ${token.error}`);
  const list = curlJson([
    '--proxy', proxy,
    '-H', 'Authorization: Bearer ' + token.access_token,
    'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=id,snippet,status&broadcastStatus=all&maxResults=25',
  ]);
  if (list.error) throw new Error(`liveBroadcasts.list failed: ${list.error.message ?? 'unknown'}`);
  return (list.items ?? []).map((item) => ({
    id: item.id,
    title: item.snippet?.title ?? null,
    lifeCycleStatus: item.status?.lifeCycleStatus ?? null,
    privacyStatus: item.status?.privacyStatus ?? null,
  }));
}

try {
  const broadcasts = proxy ? checkViaCurl() : await createYouTubeLiveApi(credentials).listBroadcasts({ broadcastStatus: 'all' });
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
