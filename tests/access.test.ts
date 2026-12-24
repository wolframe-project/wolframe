import './setup.ts';
import { afterEach, describe, expect, test } from 'bun:test';
import { copyFileSync, existsSync, readdirSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { access, need, userOf } from '../src/lib/server/access.ts';
import { backup, blobPath, cleanBlobs, DATA_DIR, db, putBlob } from '../src/lib/server/db.ts';

const env = { ...process.env };
afterEach(() => {
	for (const k of ['PROXY_SECRET', 'DEV_USER', 'NODE_ENV'])
		if (env[k] === undefined) delete process.env[k];
		else process.env[k] = env[k];
});
const req = (headers: Record<string, string> = {}) => new Request('http://x/', { headers });

describe('userOf', () => {
	test('only the proxy can name the user', () => {
		process.env.PROXY_SECRET = 'right';
		expect(userOf(req({ 'remote-user': 'ana' }))).toBeNull();
		expect(userOf(req({ 'remote-user': 'ana', 'x-proxy-secret': 'wrong' }))).toBeNull();
		expect(userOf(req({ 'x-proxy-secret': 'right' }))).toBeNull();
		expect(
			userOf(req({ 'remote-user': 'ana', 'remote-name': 'Ana B', 'x-proxy-secret': 'right' }))
		).toEqual({ name: 'ana', display: 'Ana B' });
	});
	test('without a configured secret nobody is let in by headers', () => {
		delete process.env.PROXY_SECRET;
		expect(userOf(req({ 'remote-user': 'ana' }))).toBeNull();
		expect(userOf(req({ 'remote-user': 'ana', 'x-proxy-secret': '' }))).toBeNull();
	});
	test('umlauts in the name: the proxy sends UTF-8 bytes', () => {
		process.env.PROXY_SECRET = 'right';
		const sent = Buffer.from('Jörg', 'utf8').toString('latin1');
		const u = userOf(
			req({ 'remote-user': 'joerg', 'remote-name': sent, 'x-proxy-secret': 'right' })
		);
		expect(u?.display).toBe('Jörg');
	});
	test('DEV_USER counts only in development', () => {
		process.env.DEV_USER = 'dev';
		process.env.NODE_ENV = 'development';
		expect(userOf(req())?.name).toBe('dev');
		process.env.NODE_ENV = 'production';
		expect(userOf(req())).toBeNull();
		delete process.env.NODE_ENV; // `bun ./build` without it is no development either
		expect(userOf(req())).toBeNull();
	});
});

const doc = (id: string, deleted: string | null = null) =>
	db.run(
		"INSERT INTO documents (id, owner, title, main, created, edited, deleted) VALUES (?, 'owner', '', '', '', '', ?)",
		[id, deleted]
	);

describe('access', () => {
	test('roles, strangers and unknown documents', () => {
		doc('d1');
		db.run(
			"INSERT INTO members (doc, user, role) VALUES ('d1', 'w', 'write'), ('d1', 'r', 'read')"
		);
		expect(access('owner', 'd1')).toBe('owner');
		expect(access('w', 'd1')).toBe('write');
		expect(access('r', 'd1')).toBe('read');
		expect(access('stranger', 'd1')).toBeNull();
		expect(access('owner', 'nope')).toBeNull();
	});
	test('in the trash only its owner reaches it', () => {
		doc('d2', '2026-12-01T00:00:00.000Z');
		db.run("INSERT INTO members (doc, user, role) VALUES ('d2', 'w', 'write')");
		expect(access('owner', 'd2')).toBe('owner');
		expect(access('w', 'd2')).toBeNull();
	});
	test('need: 404 for strangers, 403 for a role that is too low', () => {
		const event = (user: string) => ({
			locals: { user: { name: user, display: '' } },
			params: { id: 'd1' }
		});
		const status = (user: string, role: 'owner' | 'write' | 'read') => {
			try {
				return need(event(user), role);
			} catch (e) {
				return (e as { status: number }).status;
			}
		};
		expect(status('owner', 'owner')).toBe('owner');
		expect(status('w', 'write')).toBe('w');
		expect(status('w', 'owner')).toBe(403);
		expect(status('r', 'write')).toBe(403);
		expect(status('stranger', 'read')).toBe(404);
	});
});

describe('blobs and backups', () => {
	const bytes = (s: string) => new TextEncoder().encode(s);
	test('blobPath takes nothing but a hash', () => {
		for (const bad of ['../x', '', 'a'.repeat(63), 'A'.repeat(64), `${'a'.repeat(64)}/..`])
			expect(() => blobPath(bad)).toThrow();
	});
	test('the same bytes are one blob', () => {
		expect(putBlob('d1', bytes('same'))).toBe(putBlob('d2', bytes('same')));
	});
	test('the newest 14 backups are kept', () => {
		const file = backup();
		const dir = join(DATA_DIR, 'backups');
		for (let d = 1; d <= 20; d++)
			copyFileSync(file, join(dir, `wolframe-2025-01-${String(d).padStart(2, '0')}.db`));
		backup();
		const left = readdirSync(dir).sort();
		expect(left).toHaveLength(14);
		expect(left.at(-1)).toBe(file.split('/').pop()!);
		expect(left[0]).toBe('wolframe-2025-01-08.db');
	});
	test('a blob goes once neither the database nor a kept backup refers to it', () => {
		const old = putBlob('d1', bytes('only in the backup'));
		const now = putBlob('d1', bytes('in use'));
		backup();
		db.run('DELETE FROM doc_blobs WHERE hash = ?', [old]);
		const never = putBlob('d1', bytes('nowhere'));
		db.run('DELETE FROM doc_blobs WHERE hash = ?', [never]);
		// a new one stays: the database may have been restored from before its upload
		cleanBlobs();
		expect(existsSync(blobPath(never))).toBe(true);
		const long = new Date(Date.now() - 16 * 86_400_000);
		for (const h of [old, now, never]) utimesSync(blobPath(h), long, long);
		cleanBlobs();
		expect([old, now, never].map((h) => existsSync(blobPath(h)))).toEqual([true, true, false]);
		for (const f of readdirSync(join(DATA_DIR, 'backups'))) rmSync(join(DATA_DIR, 'backups', f));
		cleanBlobs();
		expect([old, now].map((h) => existsSync(blobPath(h)))).toEqual([false, true]);
	});
	test('a backup that cannot be read stops the clean-up', () => {
		const h = putBlob('d1', bytes('perhaps in the broken backup'));
		db.run('DELETE FROM doc_blobs WHERE hash = ?', [h]);
		const broken = join(DATA_DIR, 'backups', 'wolframe-2026-01-01.db');
		writeFileSync(broken, 'not a database');
		expect(() => cleanBlobs()).toThrow();
		expect(existsSync(blobPath(h))).toBe(true);
		rmSync(broken);
	});
});
