// Where a package may be used: the document that imports it decides, not who reads it.
import './setup.ts';
import { beforeEach, describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { addBlob, addText, files, replaceFile } from '../src/lib/project.ts';
import { Refused } from '../src/lib/server/access.ts';
import { rmSync } from 'node:fs';
import { blobPath, db } from '../src/lib/server/db.ts';
import { append, copy, create, forget, purge, setDeleted, state } from '../src/lib/server/docs.ts';
import {
	archive,
	catchUpUses,
	effect,
	fromTemplate,
	ownPackages,
	release,
	setReach,
	status,
	unreleased,
	type Reach
} from '../src/lib/server/own.ts';
import {
	createTeam,
	moveTo,
	removeMember,
	removeTeamMember,
	setMember,
	setTeamMember,
	teamKey
} from '../src/lib/server/teams.ts';

let team = '';
let other = '';
beforeEach(() => {
	for (const { id } of db.query<{ id: string }, []>('SELECT id FROM documents').all()) forget(id);
	for (const t of [
		...['documents', 'updates', 'members', 'manifests', 'packages', 'releases', 'users', 'uses'],
		...['namespaces', 'teams', 'team_members', 'folders', 'placed', 'package_teams']
	])
		db.run(`DELETE FROM ${t}`);
	team = createTeam('ann', 'Lab', 'lab');
	other = createTeam('ann', 'Club', 'club');
	setTeamMember('ann', team, 'bob', 'write');
	setTeamMember('ann', team, 'rea', 'read');
});
const pack = (user: string, name = 'sheet', owner = user, version = '1.0.0', lib = '#let x = 1') =>
	create(
		user,
		`Doc ${name}`,
		(d) => {
			addText(
				d,
				'typst.toml',
				`[package]\nname = "${name}"\nversion = "${version}"\nentrypoint = "lib.typ"\n[template]\npath = "t"\nentrypoint = "main.typ"\n`
			);
			addText(d, 'lib.typ', lib);
			addText(d, 't/main.typ', 'T');
		},
		owner
	);
const using = (user: string, spec: string, owner = user) =>
	create(user, `Uses ${spec}`, (d) => addText(d, 'main.typ', `#import "@${spec}": *`), owner);
function put(id: string, path: string, text: string) {
	const d = new Y.Doc();
	Y.applyUpdate(d, state(id).update);
	const sv = Y.encodeStateVector(d);
	replaceFile(d, files(d).find((f) => f.path === path)!.id, { text });
	append(id, 'x', Y.encodeStateAsUpdate(d, sv));
}
const reach = (who: Reach['who'], ...teams: string[]): Reach => ({ who, teams });
const gets = (user: string, doc: string, name = 'ann/sheet', version = '1.0.0') =>
	!!archive(user, name, version, { doc });

describe('every reach against every kind of document', () => {
	// whose document: ann's, her teams', of somebody in the team, of a stranger
	const table: [Reach['who'], boolean[]][] = [
		['own', [true, false, false, false, false]],
		['teams', [true, true, false, false, false]],
		['all-teams', [true, true, true, false, false]],
		['public', [true, true, true, true, true]]
	];
	for (const [who, want] of table)
		test(`of a user: ${who}`, async () => {
			const id = pack('ann');
			await release('ann', id, '1.0.0', reach(who, ...(who === 'teams' ? [team] : [])));
			const docs = [
				create('ann', 'D'),
				create('ann', 'D', undefined, teamKey(team)),
				create('ann', 'D', undefined, teamKey(other)),
				create('bob', 'D'),
				create('eve', 'D')
			];
			const users = ['ann', 'ann', 'ann', 'bob', 'eve'];
			expect(docs.map((d, i) => gets(users[i], d))).toEqual(want);
			const listed = docs.map((doc, i) =>
				ownPackages(users[i], { doc }).some((p) => p.name === 'sheet')
			);
			// (ann also sees it where only she could use it, as she can open it)
			expect(listed.slice(3)).toEqual(want.slice(3));
			expect(listed.slice(0, 3)).toEqual(want.slice(0, 3));
		});
	const ofTeam: [Reach['who'], boolean[]][] = [
		['own', [true, false, false, false]],
		['members', [true, true, false, false]],
		['public', [true, true, true, true]]
	];
	for (const [who, want] of ofTeam)
		test(`of a team: ${who}`, async () => {
			const id = pack('ann', 'sheet', teamKey(team));
			await release('ann', id, '1.0.0', reach(who));
			const docs = [
				create('bob', 'D', undefined, teamKey(team)),
				create('bob', 'D'),
				create('ann', 'D', undefined, teamKey(other)),
				create('eve', 'D')
			];
			const users = ['bob', 'bob', 'ann', 'eve'];
			expect(docs.map((d, i) => gets(users[i], d, 'lab/sheet'))).toEqual(want);
		});
	test('the first release is for the owner’s documents only, later ones keep the choice', async () => {
		const id = pack('ann');
		await release('ann', id, '1.0.0');
		expect(status('ann', id)!.reach).toEqual(reach('own'));
		setReach('ann', id, reach('teams', team));
		put(id, 'typst.toml', '[package]\nname="sheet"\nversion="1.1.0"\nentrypoint="lib.typ"');
		await release('ann', id, '1.1.0');
		expect(status('ann', id)!.reach).toEqual(reach('teams', team));
	});
	test('what fits only a team, or only a user, is refused; so is a team one isn’t in', async () => {
		const [mine, ours] = [pack('ann'), pack('ann', 'sheet', teamKey(team))];
		const strange = createTeam('eve', 'E', 'e');
		const no = async (id: string, r: Reach) =>
			expect(await release('ann', id, '1.0.0', r).catch((e) => e)).toBeInstanceOf(Refused);
		await no(mine, reach('members'));
		await no(ours, reach('all-teams'));
		await no(mine, reach('teams'));
		await no(mine, reach('teams', strange));
		expect(() => setReach('bob', ours, reach('public'))).toThrow(Refused);
		expect(db.query('SELECT 1 FROM packages').all()).toEqual([]);
	});
	test('packages released before there was a choice are for everybody', () => {
		db.run("INSERT INTO packages (name, doc) VALUES ('ann/old', 'x')");
		expect(db.query('SELECT reach FROM packages').get()).toEqual({ reach: 'public' });
	});
});

describe('who gets it through a document', () => {
	test('whoever the document is shared with gets what it uses', async () => {
		await release('ann', pack('ann'), '1.0.0');
		const doc = using('ann', 'ann/sheet:1.0.0');
		setMember('ann', doc, 'eve', 'read');
		// a reader can't go through the names: only what somebody who writes there has used
		expect(gets('eve', doc)).toBe(false);
		expect(gets('ann', doc)).toBe(true);
		expect(gets('eve', doc)).toBe(true);
		expect(gets('eve', create('eve', 'D'))).toBe(false);
		setMember('ann', doc, 'eve', 'write');
		await release('ann', pack('ann', 'plots'), '1.0.0');
		expect(gets('eve', doc, 'ann/plots')).toBe(true);
	});
	test('a document one can’t open opens nothing', async () => {
		await release('ann', pack('ann'), '1.0.0', reach('public'));
		const doc = using('ann', 'ann/sheet:1.0.0');
		gets('ann', doc);
		expect(gets('eve', doc)).toBe(false);
		expect(gets('eve', crypto.randomUUID())).toBe(false);
		setMember('ann', doc, 'eve', 'write');
		expect(gets('eve', doc)).toBe(true);
		db.run('DELETE FROM members');
		expect(gets('eve', doc)).toBe(false);
	});
	test('without a document it counts as one of the user’s own', async () => {
		const id = pack('ann');
		await release('ann', id, '1.0.0');
		const one = (user: string) => !!archive(user, 'ann/sheet', '1.0.0');
		expect([one('ann'), one('eve')]).toEqual([true, false]);
		// they can read it anyway
		setMember('ann', id, 'eve', 'read');
		expect(one('eve')).toBe(true);
	});
	test('not released: for those who can open it, whatever the document', () => {
		const id = pack('ann');
		const doc = using('ann', 'ann/sheet:1.0.0');
		setMember('ann', doc, 'eve', 'write');
		expect([gets('ann', doc), gets('eve', doc)]).toEqual([true, false]);
		setMember('ann', id, 'eve', 'read');
		expect(gets('eve', doc)).toBe(true);
	});
	test('what used it before the release keeps it, if its people can open the package', async () => {
		const id = pack('ann');
		for (const u of ['eve', 'dan']) setMember('ann', id, u, 'read');
		const spec = 'ann/sheet:1.0.0';
		const ours = using('ann', spec, teamKey(team));
		const [eves, dans] = [using('eve', spec), using('dan', spec)];
		for (const [u, d] of [
			['ann', ours],
			['eve', eves],
			['dan', dans]
		])
			gets(u, d);
		removeMember(id, 'dan');
		// said before it is released
		const { left, less } = await effect('ann', id, reach('own'));
		expect([left.docs.map((d) => d.id), left.more, less]).toEqual([[ours], 1, true]);
		await release('ann', id, '1.0.0');
		expect([gets('ann', ours), gets('eve', eves), gets('dan', dans)]).toEqual([true, true, false]);
		expect(gets('eve', create('eve', 'D'))).toBe(false); // a new one follows the reach
	});
	test('a document that moves while its release is packed: refused', async () => {
		const id = pack('ann');
		const slow = release('ann', id, '1.0.0').catch((e) => e);
		moveTo('ann', id, teamKey(team));
		expect(await slow).toBeInstanceOf(Refused);
		expect(db.query('SELECT 1 FROM packages').all()).toEqual([]);
	});
	test('templates follow it', async () => {
		await release('ann', pack('ann'), '1.0.0', reach('teams', team));
		const spec = 'ann/sheet:1.0.0';
		expect(await fromTemplate('bob', 'T', spec)).toBeNull();
		expect(await fromTemplate('bob', 'T', spec, teamKey(team))).toBeString();
		expect(ownPackages('bob', { owner: teamKey(team) }).map((p) => p.name)).toEqual(['sheet']);
		expect(ownPackages('bob')).toEqual([]);
	});
});

describe('what a document uses already, it keeps', () => {
	test('after the package is restricted: that version, no newer one, and no copy of it', async () => {
		const id = pack('ann');
		await release('ann', id, '1.0.0', reach('public'));
		const doc = using('eve', 'ann/sheet:1.0.0');
		expect(gets('eve', doc)).toBe(true);
		put(id, 'typst.toml', '[package]\nname="sheet"\nversion="1.1.0"\nentrypoint="lib.typ"');
		await release('ann', id, '1.1.0', reach('own'));
		expect([gets('eve', doc), gets('eve', doc, 'ann/sheet', '1.1.0')]).toEqual([true, false]);
		// also for somebody who comes later
		setMember('eve', doc, 'dan', 'read');
		expect(gets('dan', doc)).toBe(true);
		expect(gets('eve', copy('eve', doc, 'C'))).toBe(false);
		expect(ownPackages('eve', { doc }).map((p) => p.version)).toEqual(['1.0.0']);
	});
	test('after its owner left the team, and after the document moved', async () => {
		await release('bob', pack('bob'), '1.0.0', reach('all-teams'));
		const doc = using('ann', 'bob/sheet:1.0.0', teamKey(team));
		const late = using('ann', 'bob/sheet:1.0.0', teamKey(team));
		expect(gets('ann', doc, 'bob/sheet')).toBe(true);
		removeTeamMember('bob', team, 'bob');
		expect([gets('ann', doc, 'bob/sheet'), gets('ann', late, 'bob/sheet')]).toEqual([true, false]);
		moveTo('ann', doc, 'ann');
		expect(gets('ann', doc, 'bob/sheet')).toBe(true);
	});
	test('documents from before this round, that nobody has opened since', async () => {
		const id = pack('ann', 'base');
		await release('ann', id, '1.0.0', reach('public'));
		const sheet = pack('ann', 'sheet', 'ann', '1.0.0', '#import "@ann/base:1.0.0"');
		await release('ann', sheet, '1.0.0', reach('public'));
		const doc = using('eve', 'ann/sheet:1.0.0');
		db.run('PRAGMA user_version = 2');
		await catchUpUses();
		for (const d of [id, sheet]) setReach('ann', d, reach('own'));
		expect([gets('eve', doc), gets('eve', doc, 'ann/base')]).toEqual([true, true]);
		// once
		const late = using('eve', 'ann/sheet:1.0.0');
		await catchUpUses();
		expect(gets('eve', late)).toBe(false);
	});
	test('a document with a lost picture, or a lost release, stops nothing', async () => {
		const sheet = pack('ann');
		const { blob } = await release('ann', sheet, '1.0.0', reach('public'));
		const lost = create('eve', 'L', (d) => {
			addText(d, 'main.typ', '#import "@ann/sheet:1.0.0"');
			addBlob(d, 'a.png', 'a'.repeat(64));
		});
		rmSync(blobPath(blob));
		db.run('PRAGMA user_version = 2');
		await catchUpUses();
		expect(db.query('SELECT doc FROM uses').all()).toEqual([{ doc: lost }]);
	});
	test('nothing is left of a document that is gone', async () => {
		await release('ann', pack('ann'), '1.0.0');
		const doc = using('ann', 'ann/sheet:1.0.0');
		gets('ann', doc);
		setDeleted(doc, '2020-01-01T00:00:00.000Z');
		purge();
		expect(db.query('SELECT 1 FROM uses').all()).toEqual([]);
	});
});

describe('before it is changed', () => {
	test('which documents are left out: named if one can open them, else counted', async () => {
		const id = pack('ann');
		await release('ann', id, '1.0.0', reach('public'));
		const inTeam = using('ann', 'ann/sheet:1.0.0', teamKey(team));
		const mine = using('ann', 'ann/sheet:1.0.0');
		const [e1, e2, gone] = [0, 1, 2].map(() => using('eve', 'ann/sheet:1.0.0'));
		for (const d of [inTeam, mine]) gets('ann', d);
		for (const d of [e1, e2, gone]) gets('eve', d);
		put(gone, 'main.typ', 'uses it no more');
		const title = 'Uses ann/sheet:1.0.0';
		const named = { id: inTeam, title, ownerName: 'Lab' };
		const left = async (r: Reach) => (await effect('ann', id, r)).left;
		expect(await left(reach('own'))).toEqual({ docs: [named], more: 2, versions: ['1.0.0'] });
		expect(await left(reach('all-teams'))).toEqual({ docs: [], more: 2, versions: ['1.0.0'] });
		expect(await left(reach('public'))).toEqual({ docs: [], more: 0, versions: [] });
		const less = async (r: Reach) => (await effect('ann', id, r)).less;
		expect([await less(reach('all-teams')), await less(reach('public'))]).toEqual([true, false]);
		setReach('ann', id, reach('teams', team));
		expect(await less(reach('teams', team, other))).toBe(false);
		expect(await less(reach('teams', other))).toBe(true);
		setReach('ann', id, reach('own'));
		// they are out already
		expect((await left(reach('own'))).more).toBe(0);
	});
	test('also a document that uses it through another package', async () => {
		const base = pack('ann', 'base');
		await release('ann', base, '1.0.0', reach('public'));
		await release(
			'ann',
			pack('ann', 'sheet', 'ann', '1.0.0', '#import "@ann/base:1.0.0": *'),
			'1.0.0',
			reach('public')
		);
		const doc = using('eve', 'ann/sheet:1.0.0');
		for (const n of ['ann/sheet', 'ann/base']) gets('eve', doc, n);
		expect((await effect('ann', base, reach('own'))).left.more).toBe(1);
	});
	test('a package it imports that can be used in fewer places', async () => {
		await release('ann', pack('ann', 'colors'), '1.0.0', reach('teams', team));
		pack('ann', 'draft');
		const lib =
			'#import "@ann/colors:1.0.0"\n#import "@ann/draft:1.0.0"\n#import "@preview/x:1.0.0"';
		const id = pack('ann', 'sheet', 'ann', '1.0.0', lib);
		const needs = async (r: Reach) => (await effect('ann', id, r)).needs;
		const draft = { spec: '@ann/draft:1.0.0', released: false, own: false };
		const colors = { spec: '@ann/colors:1.0.0', released: true, own: false };
		expect(await needs(reach('own'))).toEqual([]);
		expect(await needs(reach('teams', team))).toEqual([draft]);
		for (const r of [reach('teams', team, other), reach('all-teams'), reach('public')])
			expect(await needs(r)).toEqual([colors, draft]);
	});
});

test('whether somebody else’s release exists isn’t told', async () => {
	await release('ann', pack('ann'), '1.0.0');
	const ask = async (v: string) =>
		(
			await effect(
				'eve',
				pack('eve', 'mine', 'eve', '1.0.0', `#import "@ann/sheet:${v}"`),
				reach('own')
			)
		).needs[0];
	const [there, not] = [await ask('1.0.0'), await ask('2.0.0')];
	expect({ ...there, spec: '' }).toEqual({ ...not, spec: '' });
	expect(there.released).toBeNull();
});

describe('sharing a document that uses something unreleased', () => {
	test('said, also when it comes through another package', async () => {
		pack('ann', 'base');
		pack('ann', 'sheet', 'ann', '1.0.0', '#import "@ann/base:1.0.0": *');
		const doc = using('ann', 'ann/sheet:1.0.0');
		expect(await unreleased('ann', doc)).toEqual(['@ann/sheet:1.0.0', '@ann/base:1.0.0']);
		expect(await unreleased('ann', create('ann', 'Plain'))).toEqual([]);
	});
	test('not if all of them can open it, or it is the package itself', async () => {
		const id = pack('ann', 'sheet', 'ann', '1.0.0', '// "@ann/sheet:1.0.0"');
		expect(await unreleased('ann', id)).toEqual([]);
		const doc = using('ann', 'ann/sheet:1.0.0');
		setMember('ann', doc, 'eve', 'read');
		expect(await unreleased('ann', doc)).toHaveLength(1);
		setMember('ann', id, 'eve', 'read');
		expect(await unreleased('ann', doc)).toEqual([]);
		pack('ann', 'ours', teamKey(team));
		expect(await unreleased('ann', using('ann', 'lab/ours:1.0.0', teamKey(team)))).toEqual([]);
	});
});
