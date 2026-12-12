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
