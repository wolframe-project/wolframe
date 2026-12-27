// Who has a document open, and where their cursors are. Only in memory: nothing of it is stored.
import type { User } from './access.ts';

/** What the others see of an open tab. */
export type Tab = {
	n: number;
	user: string;
	display: string;
	/** Different for everybody in the document, while there are enough. */
	color: number;
	cursor: unknown;
	/** The id of the file that is open there. */
	file: string | null;
};
type Say = (event: string, data: unknown) => void;
type Entry = Tab & { say: Say; leaving?: ReturnType<typeof setTimeout> };

/** A stream ends every few minutes and begins again: that is no coming and going. */
const GRACE = 3000;
export const COLORS = 4;
let last = 0;
/** By document, then by user and tab. */
const rooms = new Map<string, Map<string, Entry>>();
const keyOf = (user: string, client: string) => `${client} ${user}`;
const shown = ({ n, user, display, color, cursor, file }: Entry): Tab => ({
	n,
	user,
	display,
	color,
	cursor,
	file
});

/** To everybody who has the document open (and is one of `whom`). */
export function tell(
	doc: string,
	event: string,
	data: unknown,
	except?: string,
	whom: (user: string) => boolean = () => true
) {
	for (const [key, t] of rooms.get(doc) ?? [])
		if (key !== except && whom(t.user)) t.say(event, data);
}

/** A tab's stream begins. Returns what to call when it ends; `now`: they may not come back. */
export function join(doc: string, user: User, client: string, say: Say): (now: boolean) => void {
	const room = rooms.get(doc) ?? new Map<string, Entry>();
	rooms.set(doc, room);
	const key = keyOf(user.name, client);
	let me = room.get(key);
	const known = !!me;
	if (me) {
		clearTimeout(me.leaving);
		me.leaving = undefined;
		me.say = say;
	} else {
		const all = [...room.values()];
		const used = new Set(all.map((t) => t.color));
		const color =
			all.find((t) => t.user === user.name)?.color ??
			[...Array(COLORS).keys()].find((c) => !used.has(c)) ??
			all.length % COLORS;
		const { name, display } = user;
		me = { n: ++last, user: name, display, color, cursor: null, file: null, say };
		room.set(key, me);
	}
	const entry = me;
	say('who', [...room.values()].filter((t) => t !== entry).map(shown));
	if (!known) tell(doc, 'here', shown(entry), key);
	return (now) => {
		if (entry.say !== say) return; // its next stream has begun
		const gone = () => {
			room.delete(key);
			if (!room.size) rooms.delete(doc);
			tell(doc, 'gone', entry.n);
		};
		clearTimeout(entry.leaving);
		if (now) return gone();
		entry.say = say = () => {};
		entry.leaving = setTimeout(gone, GRACE);
		entry.leaving.unref();
	};
}

/** Nothing happens for a tab that has no stream. */
export function move(doc: string, user: string, client: string, at: Pick<Tab, 'cursor' | 'file'>) {
	const key = keyOf(user, client);
	const t = rooms.get(doc)?.get(key);
	if (!t) return;
	Object.assign(t, at);
	tell(doc, 'here', shown(t), key);
}
