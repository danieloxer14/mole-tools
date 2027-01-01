/** False when Bun runs the source. */
export const isCompiled = (): boolean => Bun.main.startsWith("/$bunfs/");
