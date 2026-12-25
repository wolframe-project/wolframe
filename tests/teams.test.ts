import './setup.ts';
import { beforeEach, describe, expect, test } from 'bun:test';
import { access, Refused, userOf } from '../src/lib/server/access.ts';
import { db } from '../src/lib/server/db.ts';
import { copy, create, forget, info, list, purge, setDeleted } from '../src/lib/server/docs.ts';
import {
	addFolder,
	changeFolder,
	folders,
	place,
	removeFolder
} from '../src/lib/server/folders.ts';
import { namespaceOf } from '../src/lib/server/namespace.ts';
import {
	createTeam,
	deleteTeam,
	mayPut,
	moveTo,
	people,
	removeMember,
	renameTeam,
	setMember,
	setTeamMember,
	removeTeamMember,
	team,
	teamKey,
	teams
} from '../src/lib/server/teams.ts';

beforeEach(() => {
	for (const { id } of db.query<{ id: string }, []>('SELECT id FROM documents').all()) forget(id);
	for (const t of [
		...['documents', 'updates', 'members', 'manifests', 'packages', 'releases', 'users'],
		...['namespaces', 'teams', 'team_members', 'folders', 'placed']
	])
		db.run(`DELETE FROM ${t}`);
});
const why = (fn: () => unknown) => {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(Refused);
		return (e as Error).message;
	}
	throw new Error('not refused');
};
/** Somebody who has signed in before. */
const seen = (...names: string[]) => {
	for (const n of names)
		db.run("INSERT OR IGNORE INTO users (name, display, seen) VALUES (?, ?, '')", [n, n]);
};
/** ann is the admin, wim writes, rea reads. */
function lab() {
	const id = createTeam('ann', 'Physics lab', 'physics-lab');
	setTeamMember('ann', id, 'wim', 'write');
	setTeamMember('ann', id, 'rea', 'read');
	return id;
}

describe('roles', () => {
	test('the list and access() agree for every mix of owner, member and team role', () => {
		const t = lab();
		const rank = { owner: 3, write: 2, read: 1 };
		for (const owner of ['x', 'someone', teamKey(t)])
			for (const member of [null, 'write', 'read'] as const)
				for (const inTeam of [null, 'admin', 'write', 'read'] as const)
					for (const deleted of [null, '2026-12-24T00:00:00.000Z']) {
						const id = create('someone', 'T', undefined, owner);
						if (member) db.run('INSERT INTO members VALUES (?, ?, ?)', [id, 'x', member]);
						db.run("DELETE FROM team_members WHERE user = 'x'");
						if (inTeam) db.run('INSERT INTO team_members VALUES (?, ?, ?)', [t, 'x', inTeam]);
						setDeleted(id, deleted);
						const ranks = [
							owner === 'x' ? 3 : 0,
							member ? rank[member] : 0,
							inTeam && owner === teamKey(t) ? { admin: 3, write: 2, read: 1 }[inTeam] : 0
						];
						const best = Math.max(...ranks);
						const role = ([null, 'read', 'write', 'owner'] as const)[best];
						const want = deleted && role !== 'owner' ? null : role;
						expect(access('x', id)).toBe(want);
						expect(access('x', id, true)).toBe(role);
						expect(list('x').find((d) => d.id === id)?.role ?? null).toBe(want);
						expect(info('x', id)?.role ?? null).toBe(want);
					}
	});
	test('nobody can sign in as a team', () => {
		process.env.PROXY_SECRET = 'right';
		const headers = { 'remote-user': 'team:1', 'x-proxy-secret': 'right' };
		expect(userOf(new Request('http://x/', { headers }))).toBeNull();
		delete process.env.PROXY_SECRET;
	});
	test('a document in a team stays when whoever made it leaves', () => {
		const t = lab();
		const id = create('wim', 'Report', undefined, teamKey(t));
		expect(access('wim', id)).toBe('write');
		expect(info('wim', id)!.team).toBe(t);
		removeTeamMember('wim', t, 'wim');
		expect(access('wim', id)).toBeNull();
		expect(access('ann', id)).toBe('owner');
	});
	test('who may put something where', () => {
		const t = lab();
		expect(['ann', 'wim', 'rea', 'eve'].map((u) => mayPut(u, teamKey(t)))).toEqual([
			...[true, true],
			...[false, false]
		]);
		expect([mayPut('ann', 'ann'), mayPut('ann', 'eve')]).toEqual([true, false]);
	});
});

describe('teams', () => {
	test('a team has its own name for packages, and keeps it', () => {
		const t = lab();
		expect(namespaceOf(teamKey(t))).toBe('physics-lab');
		renameTeam('ann', t, 'Physics');
		expect(namespaceOf(teamKey(t))).toBe('physics-lab');
		expect(teams('rea')).toEqual([{ id: t, name: 'Physics', ns: 'physics-lab', role: 'read' }]);
		expect(teams('eve')).toEqual([]);
	});
	test('a name for packages that is taken, or not possible', () => {
		namespaceOf('markus');
		db.run("INSERT INTO users VALUES ('chris', 'Chris', '')");
		expect(why(() => createTeam('ann', 'M', 'markus'))).toBe(
			'@markus is taken. Choose another name.'
		);
		// somebody who was here, but has no packages yet
		expect(why(() => createTeam('ann', 'C', 'chris'))).toBe(
			'@chris is taken. Choose another name.'
		);
		expect(why(() => createTeam('ann', 'P', 'preview'))).toBe(
			'@preview is taken. Choose another name.'
		);
		why(() => createTeam('ann', 'U', 'Über uns'));
		expect(teams('ann')).toEqual([]);
		createTeam('ann', 'L', 'lab');
		expect(namespaceOf('lab')).toBe('lab-2');
	});
	test('only admins change a team; a stranger does not learn that it is there', () => {
		const t = lab();
		for (const user of ['wim', 'rea'])
			for (const fn of [
				() => renameTeam(user, t, 'X'),
				() => deleteTeam(user, t),
				() => setTeamMember(user, t, 'eve', 'read'),
				() => removeTeamMember(user, t, 'ann')
			])
				expect(why(fn)).toBe('Only admins of the team can do that.');
		expect(team('eve', t)).toBeNull();
		expect(team('eve', 'nope')).toBeNull();
		expect(() => setTeamMember('eve', t, 'eve', 'admin')).toThrow();
		expect(team('rea', t)!.people.map((p) => [p.user, p.role])).toEqual([
			['ann', 'admin'],
			['wim', 'write'],
			['rea', 'read']
		]);
	});
	test('one admin is always left', () => {
		const t = lab();
		seen('ann', 'wim');
		const last = 'Physics lab needs an admin. Make somebody else one first.';
		expect(why(() => removeTeamMember('ann', t, 'ann'))).toBe(last);
		expect(why(() => setTeamMember('ann', t, 'ann', 'write'))).toBe(last);
		setTeamMember('ann', t, 'wim', 'admin');
		// a name with a typo, that nobody will ever sign in with
		setTeamMember('ann', t, 'wimm', 'admin');
		setTeamMember('ann', t, 'wim', 'write');
		expect(why(() => removeTeamMember('ann', t, 'ann'))).toMatch(/has signed in/);
		setTeamMember('ann', t, 'wim', 'admin');
		removeTeamMember('ann', t, 'wimm');
		removeTeamMember('ann', t, 'ann');
		expect(why(() => removeTeamMember('wim', t, 'wim'))).toBe(last);
	});
	test('a team goes only without documents, and nobody gets its name', () => {
		const t = lab();
		const id = create('ann', 'A', undefined, teamKey(t));
		create('ann', 'B', undefined, teamKey(t));
		setDeleted(id, '2020-01-01T00:00:00.000Z');
		expect(why(() => deleteTeam('ann', t))).toBe(
			'Physics lab still has 2 documents, 1 of them in the trash.'
		);
		purge();
		db.run('DELETE FROM documents');
		deleteTeam('ann', t);
		expect([teams('ann'), team('ann', t)]).toEqual([[], null]);
		expect(namespaceOf('physics-lab')).toBe('physics-lab-2');
	});
});

describe('sharing', () => {
	test('people with their roles, whoever has never been here is marked', () => {
		db.run("INSERT INTO users VALUES ('ann', 'Ann Lee', ''), ('bob', 'Bob', '')");
		const id = create('ann', 'T');
		setMember('ann', id, 'bob', 'write');
		setMember('ann', id, 'dora', 'read');
		setMember('ann', id, 'dora', 'write');
		expect(people(id)).toEqual({
			team: null,
			people: [
				{ user: 'ann', display: 'Ann Lee', known: true, role: 'owner' },
				{ user: 'bob', display: 'Bob', known: true, role: 'write' },
				{ user: 'dora', display: 'dora', known: false, role: 'write' }
			]
		});
		expect([info('ann', id)!.shared, info('bob', id)!.ownerName]).toEqual([1, 'Ann Lee']);
		removeMember(id, 'bob');
		expect(access('bob', id)).toBeNull();
		expect(why(() => setMember('ann', id, 'ann', 'read'))).toBe('The document is theirs already.');
		why(() => setMember('ann', id, ' ', 'read'));
		why(() => setMember('ann', id, 'team:x', 'read'));
	});
	test('the people of a team document: the team, and who was added', () => {
		const t = lab();
		const id = create('ann', 'T', undefined, teamKey(t));
		setMember('ann', id, 'eve', 'read');
		expect(people(id)).toEqual({
			team: { id: t, name: 'Physics lab', people: 3 },
			people: [{ user: 'eve', display: 'eve', known: false, role: 'read' }]
		});
	});
});

describe('moving', () => {
	test('into a team, and out again only by its admins', () => {
		const t = lab();
		const id = create('wim', 'T');
		const folder = addFolder('wim', 'F', null)!;
		place('wim', id, folder);
		setMember('wim', id, 'eve', 'read');
		moveTo('wim', id, teamKey(t));
		expect(info('wim', id)).toMatchObject({ role: 'write', team: t, folder: null });
		expect(access('eve', id)).toBe('read');
		expect(why(() => moveTo('wim', id, 'wim'))).toBe('Only admins of the team can take it out.');
		moveTo('ann', id, 'ann');
		expect([access('ann', id), access('wim', id)]).toEqual(['owner', null]);
	});
	test('not to somebody else, and not where one may not write', () => {
		const t = lab();
		const id = create('rea', 'T');
		for (const to of [teamKey(t), 'ann', teamKey('nope')])
			expect(why(() => moveTo('rea', id, to))).toBe('You can’t put documents there.');
		expect(access('rea', id)).toBe('owner');
	});
	test('a released package stays', () => {
		const t = lab();
		const id = create('ann', 'Sheets');
		db.run("INSERT INTO packages (name, doc) VALUES ('ann/sheet', ?)", [id]);
		expect(why(() => moveTo('ann', id, teamKey(t)))).toContain('@ann/sheet');
	});
	test('whoever gets the document needs no role of their own on it any more', () => {
		const t = lab();
		const id = create('wim', 'T', undefined, teamKey(t));
		setMember('ann', id, 'ann', 'read');
		moveTo('ann', id, 'ann');
		expect(people(id).people.map((p) => p.role)).toEqual(['owner']);
	});
});

describe('folders of a team', () => {
	test('everybody in it sees the same; readers change nothing', () => {
		const t = lab();
		const key = teamKey(t);
		const f = addFolder('wim', 'Reports', null, key)!;
		expect(addFolder('rea', 'X', null, key)).toBeNull();
		expect(addFolder('eve', 'X', null, key)).toBeNull();
		const id = create('ann', 'T', undefined, key);
		expect(place('wim', id, f)).toBe(true);
		expect([info('ann', id)!.folder, info('rea', id)!.folder]).toEqual([f, f]);
		expect(place('rea', id, null)).toBe(false);
		expect(folders('rea')).toEqual([{ id: f, name: 'Reports', parent: null, team: t }]);
		expect(folders('eve')).toEqual([]);
		expect(changeFolder('rea', f, { name: 'Y' })).toBe(false);
		expect(changeFolder('ann', f, { name: 'Y' })).toBe(true);
		// a folder isn't carried from one owner to the next
		const mine = addFolder('ann', 'Mine', null)!;
		expect(changeFolder('ann', f, { parent: mine })).toBe(false);
		expect(place('ann', id, mine)).toBe(false);
		expect(removeFolder('rea', f)).toBe(false);
		expect(removeFolder('ann', f)).toBe(true);
		expect(info('ann', id)!.folder).toBeNull();
	});
	test('whoever only shares a document has no say where it lies', () => {
		const id = create('ann', 'T');
		setMember('ann', id, 'bob', 'write');
		const f = addFolder('bob', 'F', null)!;
		expect(place('bob', id, f)).toBe(false);
		expect(place('bob', id, null)).toBe(false);
	});
});

test('a copy can go into a team', () => {
	const t = lab();
	const id = copy('wim', create('wim', 'T'), 'C', teamKey(t));
	expect(info('ann', id)).toMatchObject({ role: 'owner', team: t });
});
test('who has a document only because it was shared with them', () => {
	const t = createTeam('ann', 'Physics', 'physics-guest');
	setTeamMember('ann', t, 'bob', 'read');
	const [mine, ours] = [create('ann', 'M'), create('ann', 'O', undefined, teamKey(t))];
	for (const d of [mine, ours]) for (const u of ['bob', 'eve']) setMember('ann', d, u, 'read');
	const guest = (u: string, d: string) => info(u, d)!.guest;
	expect([guest('ann', mine), guest('bob', mine), guest('eve', mine)]).toEqual([0, 1, 1]);
	expect([guest('ann', ours), guest('bob', ours), guest('eve', ours)]).toEqual([0, 0, 1]);
});
