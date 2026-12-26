// The tabs above the editor: which files are open, by id.

export type Tabs = {
	list: string[];
	/** The one that was only looked at: the next file takes its place. */
	preview: string;
	/** Used last is last; also has closed ones. */
	used: string[];
};
export const none: Tabs = { list: [], preview: '', used: [] };

export const last = (t: Tabs) => t.used.findLast((id) => t.list.includes(id)) ?? t.list[0] ?? '';

export function opened(t: Tabs, id: string): Tabs {
	const used = [...t.used.filter((u) => u !== id), id].slice(-50);
	if (t.list.includes(id)) return { ...t, used };
	const list = [...t.list];
	const at = list.indexOf(t.preview);
	if (at >= 0) list[at] = id;
	else list.splice(list.indexOf(last(t)) + 1, 0, id);
	return { list, preview: id, used };
}
export const kept = (t: Tabs, id: string): Tabs => (t.preview === id ? { ...t, preview: '' } : t);

/** One always stays. */
export const closed = (t: Tabs, id: string): Tabs =>
	t.list.length < 2 || !t.list.includes(id)
		? t
		: { ...kept(t, id), list: t.list.filter((i) => i !== id) };

export const others = (t: Tabs, id: string): Tabs => ({
	...t,
	list: [id],
	preview: t.preview === id ? id : ''
});

/** Without files that no longer exist. */
export const only = (t: Tabs, there: ReadonlySet<string>): Tabs =>
	[...t.list, ...t.used].every((id) => there.has(id))
		? t
		: {
				list: t.list.filter((id) => there.has(id)),
				preview: there.has(t.preview) ? t.preview : '',
				used: t.used.filter((id) => there.has(id))
			};

/** To the place of another one. */
export function moved(t: Tabs, id: string, to: string): Tabs {
	const at = t.list.indexOf(to);
	if (at < 0 || !t.list.includes(id)) return t;
	const list = t.list.filter((i) => i !== id);
	list.splice(at, 0, id);
	return { ...t, list };
}

// ---- remembered in this browser, for the documents opened last ----

const KEY = 'wolframe:tabs';
const MOST = 50;

const ids = (a: unknown): string[] =>
	Array.isArray(a) ? [...new Set(a.filter((i) => typeof i === 'string'))] : [];
export function read(t: unknown): Tabs {
	const { list, preview, used } = (t ?? {}) as Record<string, unknown>;
	return { list: ids(list), preview: typeof preview === 'string' ? preview : '', used: ids(used) };
}
function all(): [doc: string, tabs: unknown][] {
	try {
		const all = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return Array.isArray(all)
			? all.filter((e) => Array.isArray(e) && typeof e[0] === 'string')
			: [];
	} catch {
		return [];
	}
}
export const load = (doc: string) => read(all().find(([d]) => d === doc)?.[1]);
export function save(doc: string, t: Tabs) {
	try {
		const others = all().filter(([d]) => d !== doc);
		localStorage.setItem(KEY, JSON.stringify([[doc, t], ...others].slice(0, MOST)));
	} catch {
		// not allowed to keep anything
	}
}
