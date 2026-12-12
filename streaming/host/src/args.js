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
