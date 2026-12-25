<script lang="ts">
	// The document's files as a tree.
	import BookText from '@lucide/svelte/icons/book-text';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Download from '@lucide/svelte/icons/download';
	import FileText from '@lucide/svelte/icons/file-text';
	import Flag from '@lucide/svelte/icons/flag';
	import FolderIcon from '@lucide/svelte/icons/folder';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Upload from '@lucide/svelte/icons/upload';
	import { toast } from 'svelte-sonner';
	import { SvelteSet } from 'svelte/reactivity';
	import { api, attempt, count, download } from '#lib/api.ts';
	import { choose } from '#lib/choice.svelte.ts';
	import {
		addBlob,
		addText,
		cleanPath,
		removeFiles,
		rename,
		renameFolder,
		replaceFile
	} from '#lib/project.ts';
	import { free, join, nameOf, parentOf, rows, type Row } from '#lib/tree.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import { asText } from '#lib/zip.ts';
	import MoreMenu from './app/MoreMenu.svelte';
	import RenameField from './app/RenameField.svelte';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let { ws }: { ws: Workspace } = $props();

	const doc = $derived(ws.sync.doc);
	const closed = new SvelteSet<string>();
	/** Folders made here that have no file yet: a document only knows its files. */
	let empty = $state.raw<string[]>([]);
	const tree = $derived(rows(ws.files, empty, closed));
	/** The folder that was clicked last: new files go there. */
	let folder = $state('');
	const selected = $derived(folder || ws.file?.path);

	let menu = $state('');
	let renaming = $state('');
	/** A new entry that is just getting its name. */
	let naming = $state<{ kind: 'file' | 'folder'; in: string } | null>(null);
	let input: HTMLInputElement;

	const isFolder = (path: string) =>
		empty.some((p) => `${p}/`.startsWith(`${path}/`)) ||
		ws.files.some((f) => f.path.startsWith(`${path}/`));
	const fileAt = (path: string) => ws.files.find((f) => f.path === path);
	const taken = (path: string) => !!fileAt(path) || isFolder(path);

	/** The path for a name typed in, or null with a word about why it can't be. */
	function pathFor(parent: string, name: string): string | null {
		const path = cleanPath(join(parent, name));
		if (!path) toast('That name can’t be used');
		else if (taken(path)) toast(`There is already a ${path}`);
		else {
			// a file can't have files inside
			for (let p = parentOf(path); p; p = parentOf(p))
				if (fileAt(p)) {
					toast(`${p} is a file`);
					return null;
				}
			return path;
		}
		return null;
	}

	function select(r: Row) {
		if (r.file) {
			ws.open = r.file.id;
			folder = '';
		} else {
			folder = r.path;
			if (!closed.delete(r.path)) closed.add(r.path);
		}
	}
	function moveTo(r: { path: string; file?: { id: string } }, path: string) {
		if (r.file) rename(doc, r.file.id, path);
		else {
			renameFolder(doc, r.path, path);
			empty = empty.map((p) =>
				`${p}/`.startsWith(`${r.path}/`) ? path + p.slice(r.path.length) : p
			);
			if (closed.delete(r.path)) closed.add(path);
			if (folder === r.path) folder = path;
		}
	}
	function renamed(r: Row, name: string | null) {
		if (name) {
			const path = pathFor(parentOf(r.path), name);
			if (!path) return false;
			moveTo(r, path);
		}
		renaming = '';
	}
	function start(kind: 'file' | 'folder') {
		const parent = folder || (ws.file ? parentOf(ws.file.path) : '');
		closed.delete(parent);
		naming = { kind, in: parent };
	}
	function named(name: string | null) {
		if (name) {
			const path = pathFor(naming!.in, name);
			if (!path) return false;
			if (naming!.kind === 'folder') {
				empty = [...empty, path];
				folder = path;
			} else {
				ws.open = addText(doc, path, '');
				folder = '';
			}
		}
		naming = null;
	}
	function remove(r: Row) {
		const gone = r.file ? [r.file] : ws.files.filter((f) => f.path.startsWith(`${r.path}/`));
		const before = empty;
		empty = empty.filter((p) => r.file || !`${p}/`.startsWith(`${r.path}/`));
		if (folder && !r.file) folder = '';
		const back = removeFiles(
			doc,
			gone.map((f) => f.id)
		);
		toast(`“${r.name}” is deleted`, {
			duration: 30_000, // the only way back
			action: { label: 'Undo', onClick: () => ((empty = before), back()) }
		});
	}
	async function save(r: Row) {
		const f = r.file!;
		const bytes = f.text
			? new TextEncoder().encode(f.text.toString())
			: await attempt(() => ws.blob(f.blob!));
		if (bytes) download(r.name, bytes as Uint8Array<ArrayBuffer>, 'application/octet-stream');
	}

	async function upload(list: File[], to: string) {
		for (const f of list)
			await attempt(async () => {
				let bytes: Uint8Array<ArrayBuffer>;
				try {
					bytes = new Uint8Array(await f.arrayBuffer());
				} catch {
					throw new Error(`${f.name} can’t be read. Folders can come as a ZIP.`);
				}
				let path = cleanPath(join(to, f.name));
				if (!path) throw new Error(`${f.name} has a name that can’t be used`);
				let old = fileAt(path);
				if (old || isFolder(path)) {
					const other = free(path, taken);
					const answer = await choose(
						to ? `${f.name} is already in ${to}` : `${f.name} is already there`,
						[
							{ value: 'both', label: 'Keep both' },
							...(old ? [{ value: 'replace', label: 'Replace' }] : [])
						],
						old
							? `Replacing it changes every place that uses it. Keeping both adds the new one as ${nameOf(other)}.`
							: `There is a folder of that name. The file can be added as ${nameOf(other)}.`
					);
					if (!answer) return;
					if (answer === 'both') [path, old] = [other, undefined];
				}
				const text = asText(path, bytes);
				if (text !== null) {
					if (old) replaceFile(doc, old.id, { text });
					else addText(doc, path, text);
					return;
				}
				const { hash } = await api<{ hash: string }>('POST', `/api/doc/${ws.sync.id}/blob`, bytes);
				ws.uploads.set(hash, bytes);
				if (old) replaceFile(doc, old.id, { blob: hash });
				else addBlob(doc, path, hash);
			});
	}

	// ---- dragging ----

	let drag = $state<Row | null>(null);
	/** The folder it would go into; null = none. */
	let over = $state<string | null>(null);
	let tip = $state({ x: 0, y: 0, text: '' });

	const target = (to: string) => ({
		ondragover: (e: DragEvent) => {
			const outside = !drag && !!e.dataTransfer?.types.includes('Files');
			if (ws.readOnly || (!drag && !outside)) return;
			e.preventDefault();
			e.stopPropagation();
			if (drag && (parentOf(drag.path) === to || `${to}/`.startsWith(`${drag.path}/`))) {
				over = null;
				return;
			}
			over = to;
			const where = to || 'the top';
			const n = [...e.dataTransfer!.items].filter((i) => i.kind === 'file').length;
			tip = {
				x: e.clientX,
				y: e.clientY,
				text: drag ? `Move to ${where}` : `Add ${count(n, 'file')} to ${where}`
			};
		},
		ondrop: (e: DragEvent) => {
			e.preventDefault();
			e.stopPropagation();
			const [r, open] = [drag, over !== null];
			over = null;
			if (!r) return void upload([...e.dataTransfer!.files], to);
			if (!open) return;
			const path = pathFor(to, r.name);
			if (path) moveTo(r, path);
			closed.delete(to);
		}
	});

	function key(e: KeyboardEvent) {
		const el = e.currentTarget as HTMLElement;
		const r = tree.find((r) => r.path === (e.target as HTMLElement).dataset.path);
		if (!r) return;
		const all = [...el.querySelectorAll<HTMLElement>('[role=treeitem]')];
		const at = all.indexOf(e.target as HTMLElement);
		if (e.key === 'F2' && !ws.readOnly) renaming = r.path;
		else if (e.key === 'ArrowDown') all[at + 1]?.focus();
		else if (e.key === 'ArrowUp') all[at - 1]?.focus();
		else if (e.key === 'ArrowRight' && !r.file) closed.delete(r.path);
		else if (e.key === 'ArrowLeft' && !r.file) closed.add(r.path);
		else return;
		e.preventDefault();
	}
	/** Who is in this file, or in a folder that is closed. */
	const inRow = (r: Row) =>
		r.file
			? ws.sync.here.in(new Set([r.file.id]))
			: closed.has(r.path)
				? ws.sync.here.in(
						new Set(ws.files.filter((f) => f.path.startsWith(`${r.path}/`)).map((f) => f.id))
					)
				: [];
	const iconOf = (r: Row) =>
		!r.file
			? FolderIcon
			: r.file.blob && /\.(png|jpe?g|gif|svg|webp|pdf)$/i.test(r.name)
				? ImageIcon
				: /\.(bib|ya?ml)$/i.test(r.name)
					? BookText
					: FileText;
	const ROW = 'flex h-6.5 w-full items-center gap-1.5 pr-2.5 pl-2 text-[13px]';
	const FIELD =
		'h-5.5 min-w-0 flex-1 rounded-[3px] border border-ring bg-background px-1 outline-none';
</script>

<svelte:window ondragend={() => ((drag = null), (over = null))} />

{#snippet lead(depth: number)}
	{#each { length: depth }, i (i)}
		<span
			class="relative h-6.5 w-3.5 shrink-0 before:absolute before:inset-y-0 before:left-1.5 before:border-l before:border-line2"
		></span>
	{/each}
{/snippet}
{#snippet newOne(depth: number)}
	{const Icon = $derived(naming!.kind === 'folder' ? FolderIcon : FileText)}
	<div class={ROW}>
		{@render lead(depth)}<span class="w-3.5 shrink-0"></span>
		<Icon class="size-3.75 shrink-0 text-muted-foreground" />
		<RenameField value="" class={FIELD} done={named} />
	</div>
{/snippet}

<nav
	aria-label="Files"
	class="flex h-full flex-col bg-panel"
	{...target('')}
	ondragleave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && (over = null)}
>
	<div class="flex h-9 shrink-0 items-center border-b pr-1.5 pl-3 text-xs font-semibold">
		<span class="flex-1">Files</span>
		{#if !ws.readOnly}
			<MoreMenu
				title="New"
				label="New file, folder or upload"
				class="size-6.5 min-w-6.5 rounded-md px-0"
			>
				{#snippet icon()}<Plus class="size-4" />{/snippet}
				<Menu.Item onSelect={() => start('file')}><FileText />New file</Menu.Item>
				<Menu.Item onSelect={() => start('folder')}><FolderPlus />New folder</Menu.Item>
				<Menu.Item onSelect={() => input.click()}><Upload />Upload files…</Menu.Item>
			</MoreMenu>
		{/if}
	</div>
	<input
		bind:this={input}
		type="file"
		multiple
		class="hidden"
		aria-label="Upload files"
		onchange={(e) => {
			const list = [...(e.currentTarget.files ?? [])];
			e.currentTarget.value = '';
			void upload(list, folder || (ws.file ? parentOf(ws.file.path) : ''));
		}}
	/>
	<div role="tree" tabindex="-1" class="min-h-0 flex-1 overflow-auto py-1" onkeydown={key}>
		{#if naming?.in === ''}{@render newOne(0)}{/if}
		{#each tree as r (r.file?.id ?? r.path)}
			{const Icon = $derived(iconOf(r))}
			{const to = $derived(r.file ? parentOf(r.path) : r.path)}
			{const people = $derived(inRow(r))}
			{#if renaming === r.path}
				<div class={[ROW, 'bg-muted shadow-[inset_2px_0_0_var(--foreground)]']}>
					{@render lead(r.depth)}<span class="w-3.5 shrink-0"></span>
					<Icon class="size-3.75 shrink-0 text-muted-foreground" />
					<RenameField value={r.name} class={FIELD} done={(name) => renamed(r, name)} />
				</div>
			{:else}
				<div class="group relative">
					<button
						role="treeitem"
						data-path={r.path}
						aria-selected={selected === r.path}
						aria-expanded={r.file ? undefined : !closed.has(r.path)}
						draggable={!ws.readOnly}
						class={[
							ROW,
							'text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-selected:bg-muted aria-selected:font-medium aria-selected:shadow-[inset_2px_0_0_var(--foreground)]',
							over && `${r.path}/`.startsWith(`${over}/`) ? 'bg-muted' : 'hover:bg-muted/60',
							drag?.path === r.path && 'opacity-45'
						]}
						onclick={() => select(r)}
						oncontextmenu={(e) => {
							e.preventDefault();
							menu = r.path;
						}}
						ondragstart={(e) => {
							e.dataTransfer!.setData('text/plain', r.path);
							drag = r;
						}}
						{...target(to)}
					>
						{@render lead(r.depth)}
						<span class="grid w-3.5 shrink-0 place-items-center text-muted-foreground">
							{#if !r.file}
								{#if closed.has(r.path)}<ChevronRight class="size-3.25" />
								{:else}<ChevronDown class="size-3.25" />{/if}
							{/if}
						</span>
						<Icon class="size-3.75 shrink-0 text-muted-foreground" />
						<span class="min-w-0 flex-1 truncate">{r.name}</span>
						{#if people.length}
							{const names = $derived(people.map((p) => p.display).join(', '))}
							<span
								role="img"
								aria-label="Here: {names}"
								title={names}
								class="flex shrink-0 group-hover:pr-5"
							>
								{#each people as p (p.user)}
									<i
										class="size-2.25 rounded-full ring-[1.5px] not-first:-ml-0.75 {selected ===
										r.path
											? 'ring-muted'
											: 'ring-panel'}"
										style="background: var(--person-{p.color})"
									></i>
								{/each}
							</span>
						{/if}
						{#if r.file?.id === ws.main}
							<span
								class={[
									'text-[11px] font-normal text-muted-foreground',
									!people.length && 'group-hover:pr-5'
								]}
							>
								main
							</span>
						{/if}
					</button>
					<MoreMenu
						title="More"
						label="More for {r.path}"
						class="absolute top-0 right-1 h-6.5 min-w-6 rounded-md px-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
						bind:open={() => menu === r.path, (o) => (menu = o ? r.path : '')}
					>
						{#if !ws.readOnly}
							{#if r.name.endsWith('.typ') && r.file && r.file.id !== ws.main}
								<Menu.Item onSelect={() => attempt(() => ws.setMeta({ main: r.file!.id }))}>
									<Flag />Use as main file
								</Menu.Item>
							{/if}
							<Menu.Item onSelect={() => (renaming = r.path)}>
								<Pencil />Rename<Menu.Shortcut>F2</Menu.Shortcut>
							</Menu.Item>
						{/if}
						{#if r.file}
							<Menu.Item onSelect={() => save(r)}><Download />Download</Menu.Item>
						{/if}
						{#if !ws.readOnly}
							<Menu.Separator />
							<Menu.Item onSelect={() => remove(r)}><Trash />Delete</Menu.Item>
						{/if}
					</MoreMenu>
				</div>
			{/if}
			{#if naming && naming.in === r.path}{@render newOne(r.depth + 1)}{/if}
		{/each}
	</div>
</nav>
{#if over !== null}
	<div class="tip" style="left: {tip.x + 14}px; top: {tip.y + 18}px">{tip.text}</div>
{/if}
