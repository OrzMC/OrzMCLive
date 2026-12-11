#!/usr/bin/env node
/**
 * One-time OAuth helper for the YouTube Live API.
 *
 * Flow: local loopback redirect (no copy/paste of codes). Prints a refresh token at the end;
 * that token is a long-lived credential - store it as a GitHub secret, never commit it.
 *
 * Usage:
 *   YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... node scripts/authorize-youtube.mjs
 *   ... --readonly     request youtube.readonly instead of youtube (health checks only)
 *   ... --manual       print the URL and read the code from stdin (headless servers)
 */
import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE_WRITE = 'https://www.googleapis.com/auth/youtube';
const SCOPE_READ = 'https://www.googleapis.com/auth/youtube.readonly';

const args = new Set(process.argv.slice(2));
const readonly = args.has('--readonly');
const manual = args.has('--manual');
const scope = readonly ? SCOPE_READ : SCOPE_WRITE;

const clientId = process.env.YOUTUBE_CLIENT_ID;
const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error('Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET (OAuth client of type "Desktop app").');
  process.exit(2);
}

function buildUrl(redirectUri) {
  const url = new URL(AUTH_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scope);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

async function exchange(code, redirectUri) {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error(`Token exchange failed (${response.status}): ${payload.error ?? 'unknown'}${payload.error_description ? ' - ' + payload.error_description : ''}`);
    process.exit(3);
  }
  return payload;
}

function report(payload) {
  if (!payload.refresh_token) {
    console.error('No refresh_token returned. Revoke the app grant and retry (prompt=consent is already set).');
    process.exit(4);
  }
  console.log('');
  console.log('Authorized. Store this refresh token as a secret (never commit or paste it):');
  console.log('');
  console.log(payload.refresh_token);
  console.log('');
  console.log('  gh secret set YOUTUBE_CLIENT_ID --repo <owner/repo>');
  console.log('  gh secret set YOUTUBE_CLIENT_SECRET --repo <owner/repo>');
  console.log('  gh secret set YOUTUBE_REFRESH_TOKEN --repo <owner/repo>');
  console.log('');
  console.log(`Scope granted: ${scope}`);
}

if (manual) {
  const redirectUri = 'http://127.0.0.1:8765';
  console.log('Open this URL, authorize, then paste the "code" parameter from the redirected address:');
  console.log('');
  console.log(buildUrl(redirectUri));
  console.log('');
  console.log('(The browser will fail to load 127.0.0.1:8765 - copy the code from its address bar.)');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const code = (await rl.question('code: ')).trim();
  rl.close();
  if (!code) {
    console.error('No code provided.');
    process.exit(2);
  }
  report(await exchange(code, redirectUri));
} else {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(error ? `Authorization failed: ${error}` : 'Authorization received. You can close this tab.');
    if (!code) {
      console.error(`Authorization failed: ${error ?? 'no code'}`);
      server.close();
      process.exit(3);
    }
    const payload = await exchange(code, redirectUri);
    report(payload);
    server.close();
    process.exit(0);
  });
  let redirectUri = '';
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      redirectUri = `http://127.0.0.1:${port}`;
      console.log('Open this URL in a browser on this machine and authorize the app:');
      console.log('');
      console.log(buildUrl(redirectUri));
      console.log('');
      console.log('Waiting for the redirect... (Ctrl+C to cancel)');
      resolve();
    });
  });
}
