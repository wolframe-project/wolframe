// What the dialogs about people have in common.
import { api, attempt } from './api.ts';
import { choose } from './choice.svelte.ts';

export const WRITE_OR_READ: { value: 'write' | 'read'; label: string; hint: string }[] = [
	{ value: 'write', label: 'Can write', hint: 'Also sees and brings back earlier versions' },
	{ value: 'read', label: 'Can read', hint: 'Sees only the document as it is now' }
];
export const IN_TEAM: { value: 'admin' | 'write' | 'read'; label: string; hint: string }[] = [
	{ value: 'admin', label: 'Admin', hint: 'Also shares, deletes, releases, manages people' },
	{ value: 'write', label: 'Can write', hint: 'Makes and changes documents' },
	{ value: 'read', label: 'Can read', hint: 'Opens documents, changes nothing' }
];

/** "Ana and Ben", "Ana, Ben and 3 more" */
export function names(all: string[], most = 3): string {
	const some =
		all.length > most ? [...all.slice(0, most - 1), `${all.length - most + 1} more`] : all;
	return new Intl.ListFormat('en-GB').format(some);
}
export const firstName = (display: string) => display.split(' ')[0];

/** Asks, and takes the user out of a document that was shared with them. True: they are out. */
export async function leave(
	doc: { id: string; title: string; ownerName: string; team: string | null },
	user: string
): Promise<boolean> {
	const who = doc.team ? `an admin of ${doc.ownerName}` : doc.ownerName;
	const ok = await choose(
		`Leave “${doc.title}”?`,
		[{ value: 'ok', label: 'Leave' }],
		`You can't open it any more until ${who} adds you again.`
	);
	if (!ok) return false;
	// (the answer to whoever has left is about a document they can't open)
	return !!(await attempt(() =>
		api('DELETE', `/api/doc/${doc.id}/member/${encodeURIComponent(user)}`)
	));
}
