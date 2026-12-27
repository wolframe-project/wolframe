import './setup.ts';
import { afterEach, describe, expect, test } from 'bun:test';
import { address, ipOf, isPublic, written } from '../src/lib/server/git/address.ts';
import { said } from '../src/lib/server/git/run.ts';

describe('the address of a repository', () => {
	const at = (s: string) => written(address(s));
	test('is understood as people copy it', () => {
		const same = 'git@github.com:ana/heat-thesis.git';
		for (const s of [
			'https://github.com/ana/heat-thesis',
			' https://github.com/ana/heat-thesis/ ',
			'https://github.com/ana/heat-thesis.git',
			'https://github.com/ana/heat-thesis/tree/main/images?x=1#y',
			'github.com/ana/heat-thesis',
			same
		])
			expect(at(s)).toBe(same);
		expect(at('https://gitlab.com/lab/sub/plates/-/tree/main')).toBe(
			'git@gitlab.com:lab/sub/plates.git'
		);
		expect(at('ssh://git@git.lab.org:2222/ana/x.git')).toBe('ssh://git@git.lab.org:2222/ana/x.git');
		expect(at('ssh://git.lab.org/srv/x.git')).toBe('ssh://git@git.lab.org:22/srv/x.git');
		expect(at('me@git.lab.org:/srv/x.git')).toBe('ssh://me@git.lab.org:22/srv/x.git');
	});
	test('and written down it is read as the same', () => {
		for (const s of [
			'me@a.org:x/y.git',
			'me@a.org:/x/y.git',
			'ssh://a.org:99/x',
			'https://a.org/x'
		]) {
			const { web: _, ...a } = address(s);
			expect(address(written(a as never))).toMatchObject(a);
		}
	});
	test('knows its page', () => {
		expect(address('git@github.com:ana/x.git').web).toBe('https://github.com/ana/x');
		expect(address('https://git.lab.org:8443/ana/x.git').web).toBe(
			'https://git.lab.org:8443/ana/x'
		);
		expect(address('git@git.lab.org:ana/x.git').web).toBeNull();
	});
	test('nothing in it can become an option, a command or another file', () => {
		for (const s of [
			...['', 'x', 'file:///etc/passwd', '/etc/passwd', '../x', 'ext::sh -c id', 'git://a.org/x'],
			...['-oProxyCommand=id:x', 'git@-oProxyCommand=id:x', '-oProxyCommand=id@a.org:x'],
			...['ssh://-oProxyCommand=id/x', 'ssh://git@a.org/-x', 'git@a.org:-x', 'git@a.org:x/../y'],
			...['git@a.org:x y', 'git@a.org:x;id', 'git@a.org:$(id)', 'git@a.org:`id`', "git@a.org:'x'"],
			...[
				'git@a.org:x\nHostName b',
				'git@a.org:%h',
				'git@a%h:x',
				'ssh://git@a.org:0/x',
				'git@a.org:'
			],
			...['https://github.com/ana', 'https://github.com', 'git@a.org:x/.git', 'ftp://a.org/x']
		])
			expect(() => address(s), s).toThrow();
		expect(() => address('https://ana:secret@github.com/ana/x')).toThrow('password');
	});
});

describe('where it leads', () => {
	const had = process.env.GIT_HOSTS;
	afterEach(() => {
		if (had === undefined) delete process.env.GIT_HOSTS;
		else process.env.GIT_HOSTS = had;
	});
	test('only public addresses count', () => {
		for (const ip of ['140.82.121.3', '172.65.251.78', '2606:4700::6810:1', '172.32.0.1'])
			expect(isPublic(ip), ip).toBe(true);
		for (const ip of [
			...['127.0.0.1', '10.1.2.3', '172.17.0.2', '192.168.0.10', '169.254.169.254', '100.100.1.1'],
			...['0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', 'x'],
			...['::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1']
		])
			expect(isPublic(ip), ip).toBe(false);
	});
	test('a private one is refused, unless it is named in GIT_HOSTS', async () => {
		delete process.env.GIT_HOSTS;
		await expect(ipOf(address('git@127.0.0.1:x'))).rejects.toThrow('public internet');
		await expect(ipOf(address('git@localhost:x'))).rejects.toThrow('public internet');
		await expect(ipOf(address('git@nowhere.invalid:x'))).rejects.toThrow('no server');
		process.env.GIT_HOSTS = 'git.home.lan, 127.0.0.1:2222';
		await expect(ipOf(address('git@127.0.0.1:x'))).rejects.toThrow('public internet');
		expect(await ipOf(address('ssh://git@127.0.0.1:2222/x'))).toBe('127.0.0.1');
	});
});

test('complaints become sentences', () => {
	const f = (s: string) => said(s).fault;
	expect(f('git@github.com: Permission denied (publickey).')).toBe('key');
	expect(f('ERROR: Repository not found.\nfatal: Could not read from remote repository.')).toBe(
		'key'
	);
	expect(f('ERROR: The key you are authenticating with has been marked as read only.')).toBe(
		'readonly'
	);
	expect(f('remote: This deploy key does not have write access to this project.')).toBe('readonly');
	expect(f('Host key verification failed.\nfatal: Could not read')).toBe('host');
	expect(f('ssh: connect to host 1.2.3.4 port 22: Connection timed out')).toBe('away');
	expect(f('! [rejected] main -> main (fetch first)')).toBe('behind');
	expect(
		said('remote: error: GH006: Protected branch update failed.\n ! [remote rejected]').message
	).toContain('GH006: Protected branch');
	expect(said('fatal: something in /data/git/123/repo.git').message).not.toContain('/data');
});
