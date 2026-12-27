export const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
const SIGNS: Record<string, string> = { Alt: '⌥', Shift: '⇧', Mod: '⌘' };
/** Keys as they are called on this computer: "Mod+Shift+F" is ⇧⌘F or Ctrl+Shift+F. */
export function keyText(keys: string, onMac = mac): string {
	const all = keys.split('+');
	const last = all.pop()!;
	if (!onMac) return [...all.map((k) => (k === 'Mod' ? 'Ctrl' : k)), last].join('+');
	const held = ['Shift', 'Alt', 'Mod'].filter((k) => all.includes(k)).map((k) => SIGNS[k]);
	return held.join('') + (held.length && /^[a-z]|^Space/.test(last) ? ` ${last}` : last);
}
/** Cmd on a Mac, Ctrl elsewhere, and none of the others. */
export const withMod = (e: KeyboardEvent) =>
	(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;
