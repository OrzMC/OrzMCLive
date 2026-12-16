/**
 * Locates and tails the Minecraft client log so the host can observe AuthMe-style login prompts
 * before starting the broadcast. Reading the log is the only supported signal: the server does not
 * expose a login API, and we must never put the password on screen or in argv.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Extracts the Minecraft version from orzmc client args (`-v 26.3`, `--version 26.3`). */
export function clientVersionFromArgs(clientArgs = []) {
  for (let i = 0; i < clientArgs.length; i += 1) {
    const arg = String(clientArgs[i]);
    if (arg === '-v' || arg === '--version') return clientArgs[i + 1] ?? null;
    if (arg.startsWith('--version=')) return arg.slice('--version='.length);
  }
  return null;
}

/**
 * Resolution order:
 *   1. ORZMC_CLIENT_LOG (explicit override, also used by tests)
 *   2. orzmc's default layout: <home>/minecraft/versions/<version>/client/logs/latest.log
 *      (plus the plain .minecraft layout as a fallback for other launchers)
 */
export function resolveClientLogPath({
  env = process.env,
  clientArgs = [],
  platform = process.platform,
  home = homedir(),
} = {}) {
  if (env.ORZMC_CLIENT_LOG) return env.ORZMC_CLIENT_LOG;
  const version = clientVersionFromArgs(clientArgs);
  const roots = platform === 'win32'
    ? [join(home, 'minecraft')]
    : [join(home, 'minecraft'), join(home, '.minecraft')];
  const candidates = [];
  for (const root of roots) {
    if (version) {
      candidates.push(join(root, 'versions', version, 'client', 'logs', 'latest.log'));
      candidates.push(join(root, 'versions', version, 'logs', 'latest.log'));
    }
    candidates.push(join(root, 'logs', 'latest.log'));
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

/**
 * Tails only complete lines from the end of a log file. If the file shrinks (Minecraft rotates
 * `latest.log` on a new client start) the offset resets so the new session is read from the top.
 */
export function createLogTailer(path, { initialOffset = 0 } = {}) {
  let offset = initialOffset;
  return {
    path,
    readNewLines() {
      let buffer;
      try {
        buffer = readFileSync(path);
      } catch {
        return [];
      }
      if (buffer.length < offset) offset = 0;
      if (buffer.length <= offset) return [];
      const slice = buffer.subarray(offset);
      const lastNewline = slice.lastIndexOf(0x0a);
      if (lastNewline < 0) return [];
      const text = slice.subarray(0, lastNewline + 1).toString('utf8');
      offset += lastNewline + 1;
      return text.split(/\r?\n/).filter((line) => line.length > 0);
    },
    reset() {
      offset = 0;
    },
    get offset() {
      return offset;
    },
  };
}
