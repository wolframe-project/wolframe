// Whether a place is in a table, without asking the compiler: a right click has to be answered at
// once. It can be wrong when brackets are part of the text, so the compiler has the last word.
const CLOSES: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

export function inTable(text: string, pos: number): boolean {
	for (const m of text.matchAll(/(?<![\p{L}\p{N}_-])(?:table|grid)(?=[([])/gu)) {
		if (m.index > pos) break;
		if (ends(text, m.index + m[0].length, pos)) return true;
	}
	return false;
}
/** Whether the call whose brackets begin at `at` ends after `pos`. */
function ends(text: string, at: number, pos: number): boolean {
	const open: string[] = [];
	for (let i = at; i < text.length; i++) {
		if (i >= pos) return true;
		const c = text[i];
		if (c === '\\') i++;
		else if (c === '(' || c === '[' || c === '{') open.push(c);
		else if (c in CLOSES) {
			// (in text a ")" is just a sign, but "]" always ends it)
			const last = open.lastIndexOf(CLOSES[c]);
			if (last >= 0 && (c === ']' || last === open.length - 1)) open.length = last;
		}
		if (!open.length && text[i + 1] !== '[') return pos <= i + 1;
	}
	return true;
}
