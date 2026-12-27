// The address of a repository: read strictly, because parts of it reach `git` and `ssh`, and only
// where it leads to a public place, because the server asks for it.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Refused } from '../access.ts';

export type Address = {
	user: string;
	host: string;
	port: number;
	/** As `ssh` hands it on: from the user's home, or with `/` from the top. */
	path: string;
	/** The page it was copied from, if it was one. */
	web: string | null;
};

const HOST =
	/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const USER = /^[a-z0-9_][a-z0-9_.-]{0,63}$/i;
const PATH = /^\/?[\w.~+-]+(\/[\w.~+-]+)*$/;
/** They have the same pages for every repository. */
export const KNOWN: Record<string, { name: string; keys: string; key: string }> = {
	// from https://api.github.com/meta, 2026-12-27
	'github.com': {
		name: 'GitHub',
		keys: '/settings/keys/new',
		key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'
	},
	// from https://docs.gitlab.com/user/gitlab_com/, 2026-12-27
	'gitlab.com': {
		name: 'GitLab',
		keys: '/-/settings/repository',
		key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAfuCHKVTjquxvt6CM6tdG4SLp1Btn/nOeHHE5UOzRdf'
	}
};

/** `https://github.com/a/b`, `git@host:a/b.git` or `ssh://git@host:2222/a/b.git`. Throws `Refused`. */
export function address(typed: string): Address {
	const s = typed.trim();
	const no = () => new Refused('That is not the address of a repository.');
	let a: Address;
	const scp = /^(?:([^@/:\s]+)@)?([^@/:\s]+):(?!\/\/)(\S+)$/.exec(s);
	if (/^(https?|ssh):\/\//i.test(s) || (!scp && /^[\w-]+(\.[\w-]+)+\/\S+$/.test(s))) {
		let u: URL;
		try {
			u = new URL(s.includes('://') ? s : `https://${s}`);
		} catch {
			throw no();
		}
		if (u.password) throw new Refused('Leave the password out: Wolframe uses a key.');
		const ssh = u.protocol === 'ssh:';
		let path = ssh ? u.pathname : u.pathname.replace(/^\/+|\/+$/g, '');
		if (!ssh) {
			path = path.split('/-/')[0]; // GitLab's pages of a repository
			if (u.hostname === 'github.com') path = path.split('/').slice(0, 2).join('/');
			if (!path.endsWith('.git')) path += '.git';
		}
		const host = u.hostname.toLowerCase().replace(/\.$/, '');
		a = {
			user: (ssh && u.username) || 'git',
			host,
			port: ssh ? Number(u.port || 22) : 22,
			path,
			web: ssh ? null : `https://${u.host}/${path.replace(/\.git$/, '')}`
		};
	} else if (scp) {
		a = { user: scp[1] || 'git', host: scp[2].toLowerCase(), port: 22, path: scp[3], web: null };
	} else throw no();
	const steps = a.path.split('/');
	if (
		(!HOST.test(a.host) && isIP(a.host) !== 4) ||
		!USER.test(a.user) ||
		!PATH.test(a.path) ||
		a.path.length > 300 ||
		steps.some((p) => p === '..' || p === '.' || p === '.git' || p.startsWith('-')) ||
		!(a.port > 0 && a.port < 65_536)
	)
		throw no();
	if (a.host in KNOWN && steps.filter(Boolean).length < 2) throw no();
	if (!a.web && a.host in KNOWN && a.port === 22)
		a.web = `https://${a.host}/${a.path.replace(/^\/|\.git$/g, '')}`;
	return a;
}

/** The same address, as one text that `address()` reads again. */
export const written = ({ user, host, port, path }: Address) =>
	port === 22 && !path.startsWith('/')
		? `${user}@${host}:${path}`
		: `ssh://${user}@${host}:${port}/${path.replace(/^\//, '')}`;

const inside = new BlockList();
for (const [net, bits] of [
	...[['0.0.0.0', 8] as const, ['10.0.0.0', 8] as const, ['100.64.0.0', 10] as const],
	...[['127.0.0.0', 8] as const, ['169.254.0.0', 16] as const, ['172.16.0.0', 12] as const],
	...[['192.0.0.0', 24] as const, ['192.0.2.0', 24] as const, ['192.88.99.0', 24] as const],
	...[['192.168.0.0', 16] as const, ['198.18.0.0', 15] as const, ['198.51.100.0', 24] as const],
	...[['203.0.113.0', 24] as const, ['224.0.0.0', 3] as const]
])
	inside.addSubnet(net, bits, 'ipv4');
const outside6 = new BlockList();
outside6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [
	// Teredo and others for special use, examples, and IPv4 in other clothes
	...[['2001::', 23] as const, ['2001:db8::', 32] as const, ['2002::', 16] as const],
	['3fff::', 20] as const
])
	inside.addSubnet(net, bits, 'ipv6');

/** Can everybody on the internet reach it? */
export function isPublic(ip: string): boolean {
	const kind = isIP(ip);
	if (kind === 4) return !inside.check(ip, 'ipv4');
	return kind === 6 && outside6.check(ip, 'ipv6') && !inside.check(ip, 'ipv6');
}

/** The setting `GIT_HOSTS`: hosts (or `host:port`) that may be private ones. */
const allowed = (a: Address) =>
	(process.env.GIT_HOSTS ?? '')
		.split(',')
		.map((h) => h.trim().toLowerCase())
		.some((h) => h === a.host || h === `${a.host}:${a.port}`);

/** The one IP to connect to. Looked up here and handed on, so that it can't be another one a moment
 *  later. Throws `Refused`. */
export async function ipOf(a: Address): Promise<string> {
	let all: string[];
	try {
		all = isIP(a.host)
			? [a.host]
			: (await lookup(a.host, { all: true, verbatim: true })).map((r) => r.address);
	} catch {
		throw new Refused(`There is no server called ${a.host}.`);
	}
	if (!allowed(a) && !all.every(isPublic))
		throw new Refused(`${a.host} isn’t on the public internet. Wolframe doesn’t connect to it.`);
	return all.find((ip) => isIP(ip) === 4) ?? all[0];
}
