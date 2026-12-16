/**
 * Splits a command line into argv without invoking a shell, so configuration values can never
 * turn into shell syntax. Supports single and double quotes.
 */
export function splitArgs(input) {
  const args = [];
  let current = '';
  let quote = null;
  let hasToken = false;
  for (const char of String(input ?? '')) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      hasToken = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (hasToken || current) {
        args.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += char;
  }
  if (hasToken || current) args.push(current);
  return args;
}

/**
 * Injects the camera account into the client args so the account lives in its own environment
 * variable (`ORZMC_ACCOUNT`) instead of being duplicated inside ORZMC_CLIENT_ARGS.
 * Replaces an existing `-u/--username/--username=` value, or appends `-u <username>` if absent.
 */
export function applyUsernameArg(args, username) {
  if (typeof username !== 'string' || username.trim() === '') return args;
  const account = username.trim();
  const copy = [...args];
  for (let i = 0; i < copy.length; i += 1) {
    if ((copy[i] === '-u' || copy[i] === '--username') && i + 1 < copy.length) {
      copy[i + 1] = account;
      return copy;
    }
    if (copy[i].startsWith('--username=')) {
      copy[i] = `--username=${account}`;
      return copy;
    }
  }
  copy.push('-u', account);
  return copy;
}
