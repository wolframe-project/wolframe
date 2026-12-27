import BookText from '@lucide/svelte/icons/book-text';
import FileText from '@lucide/svelte/icons/file-text';
import ImageIcon from '@lucide/svelte/icons/image';
import type { FileEntry } from './project.ts';

export const fileIcon = (f: Pick<FileEntry, 'path'> & { blob?: unknown }) =>
	f.blob && /\.(png|jpe?g|gif|svg|webp|pdf)$/i.test(f.path)
		? ImageIcon
		: /\.(bib|ya?ml)$/i.test(f.path)
			? BookText
			: FileText;
