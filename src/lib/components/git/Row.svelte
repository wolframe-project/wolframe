<script lang="ts">
	// A file, or a document, and what has happened to it.
	import FileText from '@lucide/svelte/icons/file-text';
	import type { GitFile } from '#lib/git.ts';
	import { fileIcon } from '#lib/icons.ts';

	let { file, title, says }: { file?: GitFile; title?: string; says?: string } = $props();

	const Icon = $derived(file ? fileIcon({ path: file.path, blob: true }) : FileText);
	const words = (f: GitFile) =>
		({
			new: 'new',
			changed: 'changed',
			deleted: 'deleted',
			renamed: `renamed, was ${f.was}`,
			replaced: /\.(png|jpe?g|gif|webp|svg)$/i.test(f.path) ? 'another picture' : 'another file'
		})[f.kind] + (f.together ? ', together with your changes' : '');
</script>

<div class="flex h-7.5 items-center gap-2.25" data-row>
	<Icon class="size-3.75 shrink-0 text-muted-foreground" />
	<span class="min-w-0 truncate" title={file?.path ?? title}>{file?.path ?? title}</span>
	<small class="ml-auto max-w-3/5 shrink-0 truncate text-[12.5px] text-muted-foreground">
		{says ?? (file ? words(file) : '')}
	</small>
</div>
