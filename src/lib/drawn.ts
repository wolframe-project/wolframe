// The slides of a talk as they are drawn. Typst writes every image into every page that has it, as text.
// Firefox needs half a second for each megabyte of that, on every page anew; so the images are taken
// out, and all pages share them.
import { parse } from './patch.ts';

const DATA = /(<image\b[^>]*?href=")(data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/]+=*))(?=")/g;
const PUT = /picture:(\d+)/g;

/** A page without its images: `picture:3` stands where the fourth was. */
export type Sheet = { svg: string; width: number; height: number };

/** Takes the images out of pages, the same one only once. */
export function taker() {
	const known = new Map<string, number>();
	const images: Blob[] = [];
	const take = (svg: string) =>
		svg.replace(DATA, (_, tag: string, all: string, type: string, data: string) => {
			let n = known.get(all);
			if (n === undefined) {
				known.set(all, (n = images.length));
				const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
				images.push(new Blob([bytes], { type }));
			}
			return `${tag}picture:${n}`;
		});
	return { take, images };
}

/** Of a thumbnail's images. */
const SMALL = 480;

/** The images of one state of the slides, ready to be painted. They belong to this window. */
export class Images {
	#all: { url: string; img: HTMLImageElement; ready: Promise<void> }[] = [];

	add(n: number, blob: Blob) {
		if (this.#all[n]) return;
		const url = URL.createObjectURL(blob);
		const img = new Image();
		img.src = url;
		this.#all[n] = { url, img, ready: img.decode().catch(() => {}) };
	}
	/** A page as elements, and when it can be painted without a gap. */
	draw({ svg }: Sheet): { page: Element; ready: Promise<unknown> } {
		const page = parse(svg);
		const ready: Promise<void>[] = [];
		for (const image of page.querySelectorAll('image'))
			for (const { namespaceURI, name, value } of [...image.attributes]) {
				const n = /^picture:(\d+)$/.exec(value)?.[1];
				const one = n === undefined ? undefined : this.#all[Number(n)];
				if (n === undefined) continue;
				image.setAttributeNS(namespaceURI, name, one?.url ?? '');
				if (one) ready.push(one.ready);
			}
		return { page, ready: Promise.all(ready) };
	}
	/** For thumbnails: pages as pictures, with small images in them. Their addresses belong to this. */
	async small(sheets: Sheet[]): Promise<string[]> {
		const small = await Promise.all(this.#all.map((_, n) => this.#shrink(n)));
		return sheets.map(({ svg }) => {
			const text = svg.replace(PUT, (_, n: string) => small[Number(n)] ?? '');
			const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
			this.#urls.push(url);
			return url;
		});
	}
	#urls: string[] = [];
	async #shrink(n: number): Promise<string> {
		const { img, ready } = this.#all[n];
		await ready;
		const [w, h] = [img.naturalWidth || 300, img.naturalHeight || 150];
		const by = Math.min(1, SMALL / w);
		const canvas = document.createElement('canvas');
		[canvas.width, canvas.height] = [w, h].map((n) => Math.max(1, Math.round(n * by)));
		try {
			canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
			return canvas.toDataURL('image/webp', 0.8);
		} catch {
			return ''; // a thumbnail without it
		}
	}
	close() {
		for (const { url } of this.#all.filter(Boolean)) URL.revokeObjectURL(url);
		for (const url of this.#urls) URL.revokeObjectURL(url);
		this.#all = [];
	}
}
