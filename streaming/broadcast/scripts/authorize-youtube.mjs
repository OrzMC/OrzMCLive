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
 *   ... --code <code>  skip the browser step and exchange a code you already have
 *   ... --proxy <url>  force a proxy for the token exchange (default: HTTPS_PROXY)
 *
 * Node's fetch does NOT use the system/browser proxy. If the authorization page opens but the
 * token exchange fails, set HTTPS_PROXY (or pass --proxy) and this script will use curl instead.
 */
import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE_WRITE = 'https://www.googleapis.com/auth/youtube';
const SCOPE_READ = 'https://www.googleapis.com/auth/youtube.readonly';

const argv = process.argv.slice(2);
const args = new Set(argv);
const readonly = args.has('--readonly');
const manual = args.has('--manual') || args.has('--code');
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const providedCode = value('--code');
const redirectOverride = value('--redirect-uri');
const proxy = value('--proxy')
  ?? process.env.HTTPS_PROXY ?? process.env.https_proxy
  ?? process.env.HTTP_PROXY ?? process.env.http_proxy;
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

const exchangeParams = (code, redirectUri) => ({
  code,
  client_id: clientId,
  client_secret: clientSecret,
  redirect_uri: redirectUri,
  grant_type: 'authorization_code',
});

function inWsl() {
  try {
    return /microsoft|wsl/i.test(require('node:fs').readFileSync('/proc/version', 'utf8'));
  } catch {
    return false;
  }
}

function hostGateway() {
  const result = spawnSync('sh', ['-c', "ip route show default 2>/dev/null | awk '{print $3}'"], { encoding: 'utf8' });
  return (result.stdout ?? '').trim() || null;
}

/** Explains why a proxy is probably unreachable, with the fix for this host. */
function explainProxyFailure() {
  if (!/(127.0.0.1|localhost)/.test(proxy ?? '')) return;
  if (inWsl()) {
    const gateway = hostGateway();
    console.error('');
    console.error('Detected WSL: 127.0.0.1 inside the Linux VM is NOT the Windows host.');
    console.error('Use the host address for the proxy, for example:');
    console.error(`  ip route show default | awk '{print $3}'${gateway ? '   # -> ' + gateway : ''}`);
    console.error(`  HTTPS_PROXY=http://${gateway ?? '<windows-host-ip>'}:7890 node scripts/authorize-youtube.mjs ...`);
    console.error('Alternatively run this script from Windows (PowerShell) where 127.0.0.1 is the host.');
  } else {
    console.error('');
    console.error('127.0.0.1 does not look like a running proxy. Check the port, or run the script in the');
    console.error('same environment as the browser (Windows host / desktop session).');
  }
}

/** Token exchange through curl, which honours proxy settings (Node's fetch does not). */
function exchangeViaCurl(code, redirectUri) {
  const args = ['-sS', '--max-time', '60', '--proxy', proxy, '-X', 'POST', TOKEN_URL];
  for (const [key, value_] of Object.entries(exchangeParams(code, redirectUri))) {
    args.push('--data-urlencode', `${key}=${value_}`);
  }
  const result = spawnSync('curl', args, { encoding: 'utf8' });
  if (result.error) {
    console.error(`curl could not start: ${result.error.message}`);
    process.exit(3);
  }
  if (result.status !== 0) {
    console.error(`curl exited with code ${result.status}`);
    const tail = (result.stderr ?? '').trim().split('\n').filter(Boolean).slice(-3).join(' | ');
    if (tail) console.error(`curl: ${tail}`);
    explainProxyFailure();
    process.exit(3);
  }
  const text = (result.stdout ?? '').trim();
  if (!text) {
    console.error('curl returned an empty body: the proxy accepted the connection but did not forward HTTPS.');
    explainProxyFailure();
    process.exit(3);
  }
  try {
    return JSON.parse(text);
  } catch {
    console.error('Token exchange returned non-JSON output:');
    console.error(text.slice(0, 400));
    process.exit(3);
  }
}

async function exchange(code, redirectUri) {
  let payload;
  if (proxy) {
    console.error(`Using proxy for the token exchange: ${proxy}`);
    payload = exchangeViaCurl(code, redirectUri);
  } else {
    let response;
    try {
      response = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(exchangeParams(code, redirectUri)).toString(),
      });
    } catch (error) {
      console.error(`Token exchange could not reach Google: ${error.message}`);
      console.error('If your browser uses a proxy, re-run with HTTPS_PROXY=<proxy> or --proxy <proxy>.');
      process.exit(3);
    }
    payload = await response.json().catch(() => ({}));
    if (!response.ok) payload = { ...payload, __status: response.status };
  }
  if (payload.error) {
    console.error(`Token exchange failed: ${payload.error}${payload.error_description ? ' - ' + payload.error_description : ''}`);
    if (payload.error === 'redirect_uri_mismatch') {
      console.error('The redirect URI must match the OAuth client. Desktop clients accept http://127.0.0.1:<port>;');
      console.error('for OAuth Playground use a "Web application" client and add https://developers.google.com/oauthplayground.');
    }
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

if (providedCode) {
  const redirectUri = redirectOverride ?? 'http://127.0.0.1:8765';
  report(await exchange(providedCode.trim(), redirectUri));
} else if (manual) {
  const redirectUri = redirectOverride ?? 'http://127.0.0.1:8765';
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
