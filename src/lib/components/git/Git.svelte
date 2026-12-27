<script lang="ts">
	// The Git window: commit, pull and push, each by hand.
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import GitBranch from '@lucide/svelte/icons/git-branch';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import Unplug from '@lucide/svelte/icons/unplug';
	import UserRound from '@lucide/svelte/icons/user-round';
	import { attempt, count } from '#lib/api.ts';
	import { choose } from '#lib/choice.svelte.ts';
	import MoreMenu from '#lib/components/app/MoreMenu.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import * as Menu from '#lib/components/ui/dropdown-menu/index.ts';
	import type { Git } from '#lib/git.svelte.ts';
	import type { GitDoc } from '#lib/git.ts';
	import { isToday, time, when } from '#lib/when.ts';
	import Conflicts from './Conflicts.svelte';
	import Connect from './Connect.svelte';
	import Head from './Head.svelte';
	import Name from './Name.svelte';
	import Pull from './Pull.svelte';
	import Row from './Row.svelte';
	import Say from './Say.svelte';

	let {
		git,
		title = 'Git',
		whose,
		doc,
		back
	}: {
		git: Git;
		title?: string;
		/** Of all documents: "my documents", "Heat lab". */
		whose?: string;
		/** Of one document: its title. */
		doc?: string;
		/** Where the focus goes afterwards. */
		back?: () => void;
	} = $props();

	const info = $derived(git.state);
	const repo = $derived(info?.repo ?? null);
	const all = $derived(whose !== undefined);
	const waiting = $derived(
		!info ? 0 : all ? info.docs.length : info.files.length + Number(info.title)
	);
	const site = $derived(repo?.site ?? '');

	const pulled = $derived.by((): [string, string] => {
		if (!info) return ['', ''];
		if (info.behind) return [count(info.behind, 'new commit'), `from ${info.behindBy.join(', ')}`];
		if (git.looking) return ['Nothing new', 'looking…'];
		if (!info.looked) return ['Nothing new', 'not looked yet'];
		const ago = Date.now() - new Date(info.looked).getTime();
		const at = isToday(info.looked) ? time(info.looked) : when(info.looked);
		return ['Nothing new', ago < 60_000 ? 'looked just now' : `looked ${at}`];
	});
	const pushed = $derived.by((): [string, string] => {
		if (!info) return ['', ''];
		if (!info.ahead)
			return ['Nothing to push', info.log.length ? `all at ${site}` : 'no commits yet'];
		const more = info.behind
			? 'pull first'
			: repo!.shared
				? `of ${count(info.aheadDocs, 'document')}`
				: `not at ${site} yet`;
		return [count(info.ahead, 'commit'), more];
	});
	const DOING = $derived({
		commit: 'Committing…',
		push: `Pushing ${count(info?.ahead ?? 0, 'commit')} to ${site}…`,
		pull: `Pulling from ${site}…`,
		look: `Looking at ${site}…`,
		test: 'Testing the connection…'
	});
	const about = (d: GitDoc) =>
		({
			new: `new, ${count(d.files, 'file')}`,
			changed: count(d.files, 'file'),
			title: 'new title',
			gone: 'deleted'
		})[d.kind];

	async function disconnect() {
		if (!repo) return;
		const n = info!.ahead;
		const lost = n
			? `${count(n, 'commit')} ${n === 1 ? 'isn’t' : 'aren’t'} pushed yet and will be lost. `
			: '';
		const stays = all ? 'The documents stay as they are' : 'The document stays as it is';
		const ok = await choose(
			`Disconnect from ${repo.name}?`,
			[{ value: 'ok', label: 'Disconnect' }],
			`${stays}, and so does the repository. ${lost}The key is deleted here; you can also remove it at ${site}.`
		);
		if (ok) await attempt(git.disconnect);
	}

	/** The field grows with its lines. */
	const rows = $derived(Math.min(6, git.message.split('\n').length));
	const section = 'border-t px-5 pt-4 pb-4.5';
	const wide = $derived(git.view === 'places');
</script>

<Dialog.Root bind:open={() => git.view !== null, (on) => on || git.close()}>
	<Dialog.Content
		showCloseButton={false}
		aria-describedby={undefined}
		data-git={git.view}
		onInteractOutside={(e) => {
			// (choices would be lost by a click beside it)
			if (wide) e.preventDefault();
		}}
		class={[
			'flex max-h-[calc(100dvh-60px)] flex-col gap-0 overflow-hidden rounded-[14px] p-0 text-[13px] shadow-panel transition-none',
			wide
				? 'h-170 max-h-[calc(100dvh-40px)] max-w-[calc(100%-1.5rem)] sm:max-w-[min(1080px,calc(100%-1.5rem))]'
				: git.view === 'name'
					? 'sm:max-w-110'
					: 'sm:max-w-135'
		]}
		onCloseAutoFocus={(e) => {
			if (!back) return;
			e.preventDefault();
			back();
		}}
	>
		{#if git.view === 'connect' || git.view === 'key'}
			<Connect {git} {whose} {doc} />
		{:else if git.view === 'name'}
			<Name close={() => (git.view = 'main')} />
		{:else if git.view === 'pull' && git.pulling}
			<Pull {git} p={git.pulling} />
		{:else if git.view === 'places' && git.pulling}
			<Conflicts {git} p={git.pulling} />
		{:else}
			{#snippet more()}
				<MoreMenu>
					<Menu.Item onSelect={() => (git.view = 'name')}>
						<UserRound />Name for commits…
					</Menu.Item>
					{#if git.answer?.owner && (all || !repo?.shared)}
						<Menu.Item onSelect={() => (git.view = 'key')}><KeyRound />Show the key…</Menu.Item>
						<Menu.Separator />
						<Menu.Item disabled={!!git.busy} onSelect={disconnect}>
							<Unplug />Disconnect…
						</Menu.Item>
					{:else if git.answer?.owner}
						<Menu.Item onSelect={() => (git.view = 'connect')}>
							<GitBranch />A repository of its own…
						</Menu.Item>
					{/if}
				</MoreMenu>
			{/snippet}
			<Head {title} {repo} close={git.close} more={info ? more : undefined} />
			<div class="min-h-0 overflow-auto">
				{#if !info}
					<section class="px-5 pb-5">
						{#if git.trouble}
							<Say bad>{git.trouble.message}</Say>
						{:else}<Say busy>One moment…</Say>{/if}
					</section>
				{:else}
					{#if repo?.shared && !all}
						<section class="px-5 pb-3.5 leading-[1.55] text-muted-foreground">
							{#if repo.folder}
								With all your documents, this one in the folder
								<code class="font-mono text-xs text-foreground">{repo.folder}</code>.
							{:else}With all your documents.{/if}
							Pull and push are for all of them.
						</section>
					{/if}
					<section class={['px-5 pb-4.5', repo?.shared && !all && 'border-t pt-4']}>
						{#if waiting}
							<h3 class="mb-2 flex items-center gap-2 font-semibold">
								Not committed yet
								<span class="font-normal text-muted-foreground">
									{all
										? count(info.docs.length, 'document')
										: info.files.length
											? count(info.files.length, 'file')
											: 'new title'}
								</span>
							</h3>
							<div class="max-h-57 overflow-auto">
								{#each info.docs as d (d.doc + d.title)}
									<Row title={d.title} says={about(d)} />
								{/each}
								{#each info.files as f (f.path)}<Row file={f} />{/each}
								{#if info.title && !all && doc}
									<Row title={doc} says="the folder gets the new title" />
								{/if}
							</div>
							<form
								class="mt-2.5 flex items-start gap-2"
								onsubmit={(e) => (e.preventDefault(), void git.commit())}
							>
								<textarea
									aria-label="Message"
									placeholder="What have you changed?"
									{rows}
									class="min-h-9.5 min-w-0 flex-1 resize-none rounded-[9px] border border-input bg-background px-2.75 py-2 leading-[1.45] outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/35"
									bind:value={git.message}
									onkeydown={(e) => {
										if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
										e.preventDefault();
										void git.commit();
									}}></textarea>
								<Button
									type="submit"
									variant={git.message.trim() ? 'default' : 'outline'}
									class="h-9.5 rounded-[9px] px-4 text-[13px]"
									disabled={!git.message.trim() || !!git.busy}
								>
									Commit
								</Button>
							</form>
						{:else}<h3 class="font-semibold">Everything is committed</h3>{/if}
						{#if info.left.length}
							<p
								class="mt-2.5 text-[12.5px] leading-normal text-muted-foreground"
								title={info.left.join('\n')}
							>
								{#if info.left.every((f) => /(^|\/)\./.test(f))}
									{count(info.left.length, 'file')} with a dot at the start of the name
									{info.left.length === 1 ? 'stays' : 'stay'} out.
								{:else}
									{count(info.left.length, 'file')}
									{info.left.length === 1 ? 'stays' : 'stay'} out: a dot at the start of the name, or
									too large for Git.
								{/if}
							</p>
						{/if}
					</section>
					<section class={section}>
						{#if git.busy && git.busy !== 'look'}
							<Say busy>{DOING[git.busy]}</Say>
						{:else}
							{#if git.trouble}
								<Say bad class={git.trouble.what === 'look' ? '' : 'mb-4'}>
									{git.trouble.message}
									{#if git.trouble.fault === 'away'}You can commit, and push later.{/if}
									{#snippet button()}
										{#if git.trouble?.what === 'look'}
											<Button
												variant="outline"
												class="-my-0.5 h-7.5 text-[13px]"
												disabled={git.looking}
												onclick={git.look}
											>
												Try again
											</Button>
										{/if}
									{/snippet}
								</Say>
							{/if}
							{#if git.trouble?.what !== 'look'}
								<div class="grid grid-cols-2 gap-5 max-sm:grid-cols-1 max-sm:gap-3">
									<div class="flex min-w-0 items-center gap-3">
										<span class="min-w-0 flex-1">
											<b class="block font-semibold">{pulled[0]}</b>
											<small class="mt-px block truncate text-[12.5px] text-muted-foreground">
												{pulled[1]}
											</small>
										</span>
										<Button
											variant={info.behind ? 'default' : 'outline'}
											class="px-3 text-[13px]"
											onclick={git.pull}
										>
											<ArrowDown />Pull…
										</Button>
									</div>
									<div class="flex min-w-0 items-center gap-3 sm:border-l sm:pl-5">
										<span class="min-w-0 flex-1">
											<b class="block font-semibold">{pushed[0]}</b>
											<small class="mt-px block truncate text-[12.5px] text-muted-foreground">
												{pushed[1]}
											</small>
										</span>
										<Button
											variant={info.ahead && !info.behind && !waiting ? 'default' : 'outline'}
											class="px-3 text-[13px]"
											disabled={!info.ahead || !!info.behind}
											onclick={git.push}
										>
											<ArrowUp />Push
										</Button>
									</div>
								</div>
							{/if}
						{/if}
					</section>
					{#if info.log.length}
						<section class={section}>
							<h3 class="mb-2 font-semibold">Last commits</h3>
							<div class="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3.5">
								{#each info.log as c (c.id)}
									<span class="flex h-7.5 min-w-0 items-center" data-commit>
										<span class="truncate" title={c.message}>{c.message}</span>
										{#if !c.pushed}
											<span
												title="Not pushed yet"
												class="ml-2 flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
											>
												<ArrowUp class="size-3" />not pushed
											</span>
										{/if}
									</span>
									<span class="max-w-32 truncate text-[12.5px] text-muted-foreground">{c.who}</span>
									<span class="text-[12.5px] whitespace-nowrap text-muted-foreground">
										{when(c.at)}
									</span>
								{/each}
							</div>
						</section>
					{/if}
				{/if}
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
