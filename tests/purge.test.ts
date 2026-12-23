import './setup.ts';
import { expect, test } from 'bun:test';
import { db, putBlob } from '../src/lib/server/db.ts';
import { create, list, purge, setDeleted } from '../src/lib/server/docs.ts';

test('the trash is emptied after 30 days, and only of what is old', () => {
	const [old, fresh, kept] = ['old', 'fresh', 'kept'].map((t) => create('pam', t));
	putBlob(old, new Uint8Array([9]));
	setDeleted(old, new Date(Date.now() - 31 * 86_400_000).toISOString());
	setDeleted(fresh, new Date(Date.now() - 29 * 86_400_000).toISOString());
	purge();
	expect(
		list('pam')
			.map((d) => d.id)
			.sort()
	).toEqual([fresh, kept].sort());
	for (const t of ['updates', 'snapshots', 'members', 'doc_blobs', 'fts'])
		expect(db.query(`SELECT * FROM ${t} WHERE doc = ?`).all(old)).toEqual([]);
});
