/**
 * Replaces the value of `--title` in an argument list. Used so the capture target follows the
 * real window title, which changes when the client joins a server
 * ("Minecraft 26.3" -> "Minecraft 26.3 - Multiplayer (3rd-party Server)").
 */
export function replaceTitleArg(args, title) {
  if (!title) return args;
  const index = args.indexOf('--title');
  if (index < 0 || index + 1 >= args.length) return args;
  const copy = [...args];
  copy[index + 1] = title;
  return copy;
}

export function hasTitleArg(args) {
  return args.includes('--title');
}

/**
 * Vanilla appends " - Multiplayer ..." / " - Singleplayer" only after the world/server is loaded.
 * The host uses this to avoid starting the push while the client is still on the main menu: the
 * title changes during login and gdigrab would fail with "Error opening input file title=...".
 */
export function isInGameTitle(title) {
  return typeof title === 'string' && / - (Multiplayer|Singleplayer)\b/.test(title);
}
