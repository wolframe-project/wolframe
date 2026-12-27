// A Git server of our own: a real `sshd` on this machine with bare repositories. Run in `nix develop`.
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { scratch } from './setup.ts';

const run = (cwd: string, args: string[], input?: string | Uint8Array) => {
	const r = Bun.spawnSync(args, {
		cwd,
		stdin: input === undefined ? 'ignore' : Buffer.from(input),
		env: {
			PATH: process.env.PATH!,
			HOME: cwd,
			GIT_CONFIG_GLOBAL: '/dev/null',
			GIT_CONFIG_NOSYSTEM: '1',
			...{ GIT_AUTHOR_NAME: 'Ana Berg', GIT_AUTHOR_EMAIL: 'ana@example.org' },
			...{ GIT_COMMITTER_NAME: 'Ana Berg', GIT_COMMITTER_EMAIL: 'ana@example.org' }
		}
	});
	if (r.exitCode) throw new Error(`${args.join(' ')}: ${r.stderr}`);
	return r.stdout.toString();
};

/** Starts it. The keys of `letIn()` may do everything, others nothing. */
export async function gitServer() {
	const dir = realpathSync(scratch());
	const free = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = free.port!;
	await free.stop(true);
	const sshd = Bun.which('sshd');
	if (!sshd) throw new Error('No sshd: run the tests in `nix develop`');
	const newHostKey = () => {
		for (const f of ['host', 'host.pub']) rmSync(join(dir, f), { force: true });
		run(dir, ['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', join(dir, 'host')]);
	};
	newHostKey();
	const keys = join(dir, 'keys');
	writeFileSync(keys, '', { mode: 0o600 });
	chmodSync(dir, 0o700);
	// what a hosting service does: only Git, and only in here
	writeFileSync(
		join(dir, 'shell'),
		`#!/bin/sh
export PATH='${process.env.PATH}' GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
cd '${dir}' || exit 1
if [ -f slow ]; then sleep "$(cat slow)"; fi
case "$SSH_ORIGINAL_COMMAND" in
	git-receive-pack*) if [ "$1" = read ]; then
		echo 'ERROR: The key you are authenticating with has been marked as read only.' >&2; exit 1; fi;;
	git-upload-pack*) ;;
	*) echo 'Only Git' >&2; exit 1;;
esac
exec git-shell -c "$SSH_ORIGINAL_COMMAND"
`,
		{ mode: 0o755 }
	);
	writeFileSync(
		join(dir, 'config'),
		[
			...[`Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${join(dir, 'host')}`],
			...[`AuthorizedKeysFile ${keys}`, 'PasswordAuthentication no', 'UsePAM no'],
			...[
				'KbdInteractiveAuthentication no',
				'PerSourcePenalties no',
				'MaxStartups 100',
				'StrictModes no',
				`PidFile ${join(dir, 'pid')}`
			]
		].join('\n') + '\n'
	);
	let p: ReturnType<typeof spawn>;
	const up = async () => {
		p = spawn(sshd, ['-D', '-e', '-f', join(dir, 'config')], { stdio: 'ignore' });
		for (let i = 0; i < 100; i++) {
			const ok = await Bun.connect({ hostname: '127.0.0.1', port, socket: { data() {} } }).then(
				(s) => !s.end(),
				() => false
			);
			if (ok !== false) return;
			await Bun.sleep(30);
		}
		throw new Error('sshd did not start');
	};
	await up();
	const down = () => {
		p.kill();
		return new Promise((ok) => p.once('exit', ok));
	};
	process.on('exit', () => p.kill());
	process.env.GIT_HOSTS = `127.0.0.1:${port}`;

	return {
		dir,
		port,
		host: `127.0.0.1:${port}`,
		down,
		up,
		newHostKey,
		letIn(key: string, how: 'write' | 'read' = 'write') {
			writeFileSync(
				keys,
				`${readFileSync(keys, 'utf8')}command="${join(dir, 'shell')} ${how}",restrict ${key}\n`
			);
		},
		letNobodyIn: () => writeFileSync(keys, ''),
		/** Every connection waits so many seconds. */
		slow(seconds: number) {
			if (seconds) writeFileSync(join(dir, 'slow'), String(seconds));
			else rmSync(join(dir, 'slow'), { force: true });
		},
		/** An empty repository, somebody's clone of it, and its address. */
		repo(name = `r${crypto.randomUUID().slice(0, 8)}`) {
			const at = join(dir, `${name}.git`);
			run(dir, ['git', 'init', '-q', '--bare', '-b', 'main', at]);
			const work = join(dir, `${name}-ana`);
			mkdirSync(work);
			run(work, ['git', 'clone', '-q', at, '.']);
			run(work, ['git', 'checkout', '-q', '-B', 'main']);
			const git = (...args: string[]) => run(work, ['git', ...args]);
			return {
				url: `ssh://${userInfo().username}@127.0.0.1:${port}/${name}.git`.replace(
					`/${name}.git`,
					`${at}`
				),
				at,
				work,
				git,
				/** Somebody else's commit: contents, null = delete, or a function for the rest. */
				commit(
					message: string,
					files: Record<string, string | Uint8Array | null>,
					also?: (dir: string) => void
				) {
					run(work, ['sh', '-c', 'git pull -q --no-rebase origin main 2>/dev/null || true']);
					for (const [path, to] of Object.entries(files)) {
						const file = join(work, path);
						if (to === null) rmSync(file, { recursive: true });
						else {
							mkdirSync(join(file, '..'), { recursive: true });
							writeFileSync(file, to);
						}
					}
					also?.(work);
					git('add', '-A');
					git('commit', '-q', '-m', message);
					git('push', '-q', 'origin', 'main');
				},
				/** What is there now. */
				files(): Record<string, string> {
					const names = run(at, ['git', 'ls-tree', '-r', '-z', 'main'])
						.split('\0')
						.flatMap((l) => (/^\d+ blob /.test(l) ? [l.slice(l.indexOf('\t') + 1)] : []));
					return Object.fromEntries(names.map((n) => [n, run(at, ['git', 'show', `main:${n}`])]));
				},
				log: () => run(at, ['git', 'log', '--format=%an <%ae> %s', 'main']).trim().split('\n')
			};
		}
	};
}
