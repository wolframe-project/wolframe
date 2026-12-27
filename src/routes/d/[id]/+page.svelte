<script lang="ts">
	import { mode } from 'mode-watcher';
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { editorPlace } from '#lib/about.ts';
	import { api, attempt, count, download, fileName } from '#lib/api.ts';
	import { choose } from '#lib/choice.svelte.ts';
	import { bringBack, takeLater, type Later } from '#lib/history.ts';
	import Grip from '#lib/components/app/Grip.svelte';
	import Editor from '#lib/components/Editor.svelte';
	import FileList from '#lib/components/FileList.svelte';
	import FindAll from '#lib/components/FindAll.svelte';
	import Help from '#lib/components/Help.svelte';
	import FileView from '#lib/components/FileView.svelte';
	import Outline from '#lib/components/Outline.svelte';
	import Preview from '#lib/components/Preview.svelte';
	import Problems from '#lib/components/Problems.svelte';
	import Sources from '#lib/components/Sources.svelte';
	import TableEditor from '#lib/components/TableEditor.svelte';
	import Tabs from '#lib/components/Tabs.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import Tour from '#lib/components/Tour.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { hereIs } from '#lib/feedback.svelte.ts';
	import { mac } from '#lib/keys.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import { Workspace } from '#lib/workspace.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let ws = $state.raw<Workspace>();
	/** To be brought back, chosen in the history. */
	let back = $state.raw<Later | null>(null);
	const user = $derived(data.user.name);
	const id = $derived(page.params.id!);
	$effect(() => {
		const [u, i] = [user, id];
		const w = untrack(() => new Workspace(u, i));
		ws = w;
		back = takeLater(i);
		return () => {
			toast.dismiss('back');
			toast.dismiss('step'); // (its "Undo" is about this workspace)
			void w.close();
		};
	});
	$effect(() => {
		if (ws?.sync.ready) untrack(() => ws!.start());
	});
	$effect(() => {
		if (!back || !ws) return;
		// not at some later moment: it would go over what is typed until then
		if (['offline', 'signin'].includes(ws.sync.status)) return void untrack(giveUp);
		const late = setTimeout(giveUp, 10_000);
		return () => clearTimeout(late);
	});
	function giveUp() {
		back = null;
		toast("Not brought back, the server can't be reached");
	}
	$effect(() => {
		if (!back || !ws?.compiler || ws.sync.status !== 'saved') return;
		const [w, what] = [ws, back];
		untrack(() => {
			back = null;
			if (w.readOnly) return void toast('You can only read this document now');
			void attempt(async () => {
				if (!what.ids) await api('POST', `/api/doc/${what.doc}/history/back`, { seq: what.seq });
				if (ws !== w) return;
				const undo = bringBack(w.sync.doc, what.old, what.ids);
				if (what.ids) w.open = what.ids[0];
				toast(what.says, {
					id: 'back',
					duration: 30_000,
					action: { label: 'Undo', onClick: undo }
				});
			});
		});
	});
	// a jump from a document that uses this one as a package; once: `replaceState` leaves `page.url`
	// as it was
	let landed: Workspace | undefined;
	$effect(() => {
		const q = page.url.searchParams;
		const path = q.get('file');
		if (landed === ws || !path || !ws?.compiler || !ws.files.some((f) => '/' + f.path === path))
			return;
		landed = ws;
		untrack(() => {
			ws!.land(path, Number(q.get('at')) || 0, q.get('word') ?? '');
			replaceState(page.url.pathname, {});
		});
	});
	// the picture for the list of documents
	$effect(() => {
		if (!ws?.pictureOld || ws.compiler?.busy) return;
		const w = ws;
		const t = setTimeout(() => w.sendPicture().catch(() => {}), 3000);
		return () => clearTimeout(t);
	});

	// ---- no access, or no longer ----

	const refused = $derived(ws?.sync.status === 'refused');
	$effect(() => {
		if (!refused) return;
		untrack(() => {
			if (ws!.sync.unsent) void keep();
			else if (!ws!.sync.ready) {
				toast("This document doesn't exist, or you have no access to it");
				void goto('/', { replaceState: true });
			}
		});
	});
	async function keep() {
		const w = ws!;
		const answer = await choose(
			w.sync.lowered
				? 'You can only read this document now'
				: 'You no longer have access to this document',
			[
				{ value: 'zip', label: 'Download as ZIP' },
				{ value: 'new', label: 'Save as a new document' }
			],
			'Some of your changes were not sent before that. They are still in this browser; choose where they should go.',
			'Later'
		);
		if (!answer) return;
		const title = w.info?.title ?? 'Untitled';
		await attempt(async () => {
			const { bytes, missing } = await w.zip(answer === 'zip');
			if (answer === 'zip') download(`${fileName(title)}.zip`, bytes, 'application/zip');
			else {
				const to = `/api/import?title=${encodeURIComponent(title)}`;
				const made = await api<{ id: string }>('POST', to, bytes);
				await w.sync.discard();
				await goto(`/d/${made.id}`);
			}
			if (missing.length) toast(`Missing, they can't be loaded: ${missing.join(', ')}`);
		});
	}

	// ---- help, and what is sent along with feedback ----

	let help = $state(false);
	let touring = $state(false);
	/** Where the focus was before: the text, a cell of a table, a field. */
	let from: Element | null = null;
	function toggleHelp() {
		if (!help) from = document.activeElement;
		help = !help;
		// (whoever writes beside it goes on there)
		const at = document.activeElement;
		if (!help && (!at || at === document.body || at.closest('[data-help-panel]'))) goBack();
	}
	function goBack() {
		if (from instanceof HTMLElement && from.isConnected && from !== document.body) from.focus();
		else ws?.view?.focus();
	}
	function tour(yes = true) {
		if (!help)
			from = document.activeElement?.closest('[data-offer]') ? null : document.activeElement;
		remember({ toured: true });
		help = false;
		touring = yes;
		if (!yes) goBack();
	}
	/** A button for the mouse that leaves the focus where somebody writes. */
	const calmly = (e: MouseEvent) => e.preventDefault();
	$effect(() => {
		const w = ws;
		if (!w) return;
		return hereIs({
			place: () => editorPlace(w),
			copy: async () => {
				const { bytes, missing, packages } = await w.zip(true);
				const mb = (bytes.length / 2 ** 20).toFixed(1);
				const size = mb === '0.0' ? `${Math.ceil(bytes.length / 1024)} KB` : `${mb} MB`;
				const with_ = packages.length ? ` and the packages it uses (${packages.join(', ')})` : '';
				const says = `All ${count(w.files.length, 'file')} of the document${with_}, ${size}`;
				return { bytes, says: missing.length ? `${says}, without ${missing.join(', ')}` : says };
			}
		});
	});

	// ---- the panes ----

	let width = $state(window.innerWidth);
	const narrow = $derived(width < 1000);
	/** In a narrow window the files lie over the source. */
	let drawer = $state(false);
	$effect(() => {
		void ws?.open;
		untrack(() => (drawer = false));
	});
	/** … and a table over everything. */
	const covered = $derived(narrow && !!ws?.table);
	const MIN = 280;
	const finding = $derived(!!ws?.finding);
	const files = $derived((prefs.files || finding) && !narrow);
	/** The lines that were found need more room than names. */
	const least = $derived(finding ? 300 : 160);
	const left = $derived(files ? Math.min(Math.max(prefs.filesWidth, least), width - 2 * MIN) : 0);
	const right = $derived(
		Math.round(Math.max(MIN, Math.min(prefs.previewWidth * width, width - left - MIN)))
	);
	const other = $derived(ws?.file?.blob ? ws.file : null);

	function toggle() {
		if (narrow) drawer = !drawer;
		else remember({ files: !files });
		ws!.finding = false;
	}
	function findAll() {
		ws!.findAll();
		drawer = narrow;
	}
	function found() {
		ws!.finding = drawer = false;
		ws!.view?.focus();
	}
	function key(e: KeyboardEvent) {
		const only = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
		const free = !document.querySelector('[role=dialog], [role=alertdialog]');
		if (ws && free && e.key === 'F1' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
			e.preventDefault(); // the browser would open its own help
			if (!e.repeat && !document.querySelector('[role=menu]')) toggleHelp();
			return;
		}
		if (!ws || !only || e.altKey || !free) return;
		const letter = e.key.toLowerCase();
		const field = /^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName);
		if (letter === 'f' && e.shiftKey) findAll();
		else if (letter !== 'z' || e.shiftKey || field || ws.table || !ws.stepBack()) return;
		e.preventDefault();
		e.stopPropagation();
	}

	/** For the browser tests. */
	const expose = (w: Workspace) => (el: HTMLElement) => void Object.assign(el, { workspace: w });
</script>

<svelte:window bind:innerWidth={width} onkeydowncapture={key} />

{#snippet side()}
	{#if finding}
		<FindAll ws={ws!} close={found} />
	{:else}
		<div class="flex h-full flex-col bg-panel">
			<FileList ws={ws!} />
			<Outline ws={ws!} gone={() => (drawer = false)} />
		</div>
	{/if}
{/snippet}

{#if ws}
	{#key ws}
		<div data-workspace {@attach expose(ws)} class="flex h-dvh min-h-0 flex-col">
			<TopBar
				{ws}
				{narrow}
				list={files || drawer}
				toggleList={toggle}
				{findAll}
				{help}
				{toggleHelp}
				{keep}
			/>
			<div class="relative flex min-h-0 flex-1">
				{#if files}
					<div class="shrink-0" style="width: {left}px">{@render side()}</div>
					<Grip
						label="Width of the files"
						side="left"
						value={left}
						min={least}
						max={Math.min(480, width - right - MIN)}
						change={(filesWidth) => remember({ filesWidth })}
					/>
				{:else if drawer}
					<button
						class="absolute inset-0 z-10 bg-black/28"
						aria-label="Close files"
						onclick={() => (drawer = false)}
					></button>
					<div class={['absolute inset-y-0 left-0 z-10 shadow-panel', finding ? 'w-75' : 'w-60']}>
						{@render side()}
					</div>
				{/if}
				<main class="flex min-w-0 flex-1 flex-col" data-tour="source">
					<Tabs {ws} list={files || drawer} {toggle} />
					<div class="relative min-h-0 flex-1">
						<Editor {ws} />
						{#if other}<FileView {ws} path={other.path} hash={other.blob!} />{/if}
						{#if ws.table}{#key ws.table}<TableEditor {ws} t={ws.table} />{/key}{/if}
					</div>
					<Problems {ws} />
				</main>
				{#if prefs.preview}
					{#if !covered}<Grip
							label="Width of the preview"
							side="right"
							value={right}
							min={MIN}
							max={width - left - MIN}
							change={(px) => remember({ previewWidth: px / width })}
						/>{/if}
					<div class={['shrink-0', covered && 'hidden']} style="width: {right}px">
						<Preview {ws} dark={prefs.darkPages && mode.current === 'dark'} />
					</div>
				{/if}
				{#if help}
					<Help readOnly={ws.readOnly} {narrow} close={toggleHelp} tour={() => tour()} />
				{:else if !prefs.toured && ws.compiler && ws.sync.ready}
					<div
						role="note"
						data-offer
						class="absolute -top-1.5 right-13 z-16 w-71.5 rounded-xl bg-popover px-3.5 pt-3.25 pb-2.75 text-[13px] leading-normal shadow-[0_10px_30px_rgb(0_0_0/0.16)] ring-1 ring-border"
					>
						<b class="font-semibold">New here?</b>
						<p class="mt-0.5 mb-2.5 text-muted-foreground">
							A short tour shows what can't be seen at once. You find it at the question mark later,
							too.
						</p>
						<div class="flex justify-end gap-1.5">
							<Button
								variant="ghost"
								class="h-7.5 text-[13px]"
								onmousedown={calmly}
								onclick={() => tour(false)}
							>
								No thanks
							</Button>
							<Button class="h-7.5 text-[13px]" onmousedown={calmly} onclick={() => tour()}>
								Show me around
							</Button>
						</div>
					</div>
				{/if}
			</div>
		</div>
		<Sources {ws} />
		{#if touring}
			<Tour
				role={ws.readOnly ? 'read' : ws.sync.role === 'owner' ? 'owner' : 'write'}
				close={() => (touring = false)}
				back={goBack}
			/>
		{/if}
	{/key}
{/if}
