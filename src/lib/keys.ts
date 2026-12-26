export const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
/** Cmd on a Mac, Ctrl elsewhere, and none of the others. */
export const withMod = (e: KeyboardEvent) =>
	(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;
