// Finding by a few letters, for quick open.

/** Without accents, letter for letter. */
const bare = (s: string) =>
	[...s.toLowerCase()].map((c) => c.normalize('NFD')[0].padEnd(c.length)).join('');

export type Found<T> = { item: T; marks: [from: number, to: number][] };

/** Those in whose texts every word is found; best first. Marks are in the first text. */
export function find<T>(all: T[], texts: (item: T) => string[], query: string): Found<T>[] {
	const words = bare(query).split(/\s+/).filter(Boolean);
	const found = all.flatMap((item) => {
		const [name, ...more] = texts(item).map(bare);
		const marks: [number, number][] = [];
		let score = 0;
		for (const w of words) {
			let at = name.indexOf(w);
			if (at < 0) {
				if (!more.some((m) => m.includes(w))) return [];
				score += 3;
				continue;
			}
			// better at the start of a word
			for (let next = at; next >= 0; next = name.indexOf(w, next + 1))
				if (!next || /[^\p{L}\p{N}]/u.test(name[next - 1])) {
					at = next;
					break;
				}
			score += !at ? 0 : /[^\p{L}\p{N}]/u.test(name[at - 1]) ? 1 : 2;
			marks.push([at, at + w.length]);
		}
		marks.sort((a, b) => a[0] - b[0]);
		return [{ item, marks, score }];
	});
	return found.sort((a, b) => a.score - b.score).map(({ item, marks }) => ({ item, marks }));
}
