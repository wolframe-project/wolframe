<script lang="ts">
	// Connecting: the address, the key and where it goes, and whether it works.
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { count, Failed } from '#lib/api.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import type { Git } from '#lib/git.svelte.ts';
	import Head from './Head.svelte';
	import Say from './Say.svelte';

	let { git, whose, doc }: { git: Git; whose?: string; doc?: string } = $props();

	/** One that is connected already: its key once more. */
	const again = $derived(git.view === 'key');
	const repo = $derived((again ? git.state?.repo : git.answer?.pending) ?? null);
	// (somebody has gone away to add the key, and comes back)
	let step = $state<'address' | 'host' | 'key' | 'done'>(
		untrack(() => (!repo ? 'address' : repo.fingerprint ? 'host' : 'key'))
	);
	let url = $state(untrack(() => (again ? '' : (repo?.web ?? ''))));
	let compared = $state<string>();
	let wrong = $state('');
	let busy = $state(false);
	/** How many files are there. */
	let files = $state(0);
	let copied = $state(false);

	async function run(fn: () => Promise<void>) {
		if (busy) return;
		busy = true;
		wrong = '';
		try {
			await fn();
		} catch (e) {
			if (!(e instanceof Error)) throw e;
			if (!(e instanceof Failed) && !('fault' in e)) console.error(e);
			wrong = e.message;
		} finally {
			busy = false;
		}
	}
	const connect = () =>
		run(async () => {
			await git.connect(url);
			compared = undefined;
			step = repo?.fingerprint ? 'host' : 'key';
		});
	const test = () =>
		run(async () => {
			files = await git.test(compared);
			if (again) {
				toast('The connection works');
				git.view = 'main';
			} else step = 'done';
		});
	const confirmed = () => {
		compared = repo!.fingerprint!;
		step = 'key';
	};
	const back = () => {
		wrong = '';
		if (again) git.view = 'main';
		else step = 'address';
	};
	async function copy() {
		await navigator.clipboard.writeText(repo!.key);
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}
	const on = () => {
		git.view = 'main';
		if (files) void git.pull();
		else void git.look();
	};
	const n = $derived(whose ? (git.state?.docs.length ?? 0) : (git.state?.files.length ?? 0));
	const title = $derived(again ? 'The key' : whose ? `Connect all ${whose}` : 'Connect with Git');
	const strong = 'font-semibold';
	const LI = 'relative mb-3 pl-8 last:mb-0';
</script>

{#snippet nr(n: number)}
	<span
		class="absolute -top-px left-0 grid size-5.25 place-items-center rounded-full bg-muted text-xs font-semibold"
		aria-hidden="true"
	>
		{n}
	</span>
{/snippet}

<Head {title} repo={step === 'address' ? null : (repo ?? git.state?.repo)} close={git.close} />
<form
	class="contents"
	onsubmit={(e) => {
		e.preventDefault();
		if (step === 'address') void connect();
		else if (step === 'host') confirmed();
		else if (step === 'key') void test();
		else on();
	}}
>
	<div class="min-h-0 overflow-auto px-5 pb-4.5 leading-[1.55]">
		{#if step === 'address'}
			<p class="mb-3">
				{#if whose}
					One repository for all documents that belong to {whose === 'my documents'
						? 'you'
						: 'the team'}, with a folder for each. New ones are in it by themselves. Documents with
					a repository of their own stay out of it.
				{:else}
					Commit this document to a repository of your own, for example as a backup or to work on it
					with other tools as well.
				{/if}
			</p>
			<label class="block font-medium">
				Address of the repository
				<!-- svelte-ignore a11y_autofocus (the only field) -->
				<input
					autofocus
					autocomplete="off"
					autocapitalize="off"
					spellcheck={false}
					placeholder="https://github.com/…"
					class="mt-1.5 block h-9.5 w-full rounded-[9px] border border-input bg-background px-2.75 font-normal outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/35"
					bind:value={url}
				/>
				<small class="mt-1.25 block text-[12.5px] leading-normal font-normal text-muted-foreground">
					{whose
						? 'Better a private one: everything that is written in them goes into it.'
						: 'At GitHub, GitLab or any other server. Make an empty one there first, or take one that has files already.'}
				</small>
			</label>
		{:else if step === 'host' && repo}
			<p class="mb-3">
				Wolframe doesn’t know the server <b class={strong}>{repo.site}</b> yet. Compare its fingerprint
				with the one its admin has told you:
			</p>
			<div
				class="mb-3.5 rounded-[10px] border border-input px-3 py-2.5 font-mono text-xs leading-[1.55] break-all"
			>
				{repo.fingerprint}
			</div>
			<p class="text-muted-foreground">
				Asked only this once. If it is a different one later, Wolframe stops and says so. For GitHub
				and gitlab.com it is built in.
			</p>
		{:else if step === 'key' && repo}
			<p class="mb-3">
				Wolframe has made a key that opens only this repository. Add it at {repo.site}:
			</p>
			<ol>
				<li class={LI}>
					{@render nr(1)}Copy the key.
					<div
						class="mt-2 flex items-center gap-2.5 rounded-[10px] border border-input py-2.5 pr-1.5 pl-3 font-mono text-xs leading-[1.55] break-all"
					>
						<span class="flex-1" data-key>{repo.key}</span>
						<Button variant="outline" class="font-sans text-[13px]" onclick={copy}>
							{#if copied}<Check />Copied{:else}<Copy />Copy{/if}
						</Button>
					</div>
				</li>
				<li class={LI}>
					{@render nr(2)}{#if repo.keys}
						Open <a
							href={repo.keys}
							target="_blank"
							rel="noreferrer"
							class="font-medium underline decoration-input underline-offset-3 hover:decoration-foreground"
						>
							Deploy keys at {repo.site}<ExternalLink class="-mt-px ml-1 inline size-3" />
						</a>, paste it and tick “{repo.site === 'GitHub'
							? 'Allow write access'
							: 'Grant write permissions to this key'}”.
					{:else}Paste it there as a key that may read and write this repository.{/if}
				</li>
				<li class={LI}>{@render nr(3)}Come back and test it.</li>
			</ol>
		{:else if step === 'done'}
			<Say icon={Check}>
				<b class={strong}>Connected.</b>
				{#if files}
					The repository has {count(files, 'file')} already. “Pull” brings them together with those of
					{whose ? 'the documents' : 'the document'}, and asks where both have something different.
				{:else}
					The repository is empty. Commit {doc ? 'your' : 'the'}
					{count(n, whose ? 'document' : 'file')} and push them.
				{/if}
			</Say>
		{/if}
		{#if wrong}<Say bad class="mt-3.5">{wrong}</Say>{/if}
	</div>
	<footer class="flex shrink-0 items-center justify-end gap-2 border-t px-5 pt-3.5 pb-4.5">
		<Button
			variant="ghost"
			class="text-[13px] text-muted-foreground"
			onclick={step === 'address' ? git.close : step === 'done' ? git.close : back}
		>
			{step === 'address' ? 'Cancel' : step === 'done' ? 'Later' : 'Back'}
		</Button>
		<Button
			type="submit"
			class="text-[13px]"
			disabled={busy || (step === 'address' && !url.trim())}
		>
			{#if step === 'address'}{busy ? 'One moment…' : 'Continue'}
			{:else if step === 'host'}It’s the right one
			{:else if step === 'key'}{busy ? 'Testing…' : wrong ? 'Test again' : 'Test the connection'}
			{:else}{files ? 'Pull…' : 'Go on to the first commit'}{/if}
		</Button>
	</footer>
</form>
