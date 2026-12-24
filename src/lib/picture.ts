// The first page as a small picture, for the list of documents.
const WIDTH = 480;
const MAX = 300 * 1024; // what the server takes

export async function firstPage(svg: string, width: number, height: number): Promise<Blob | null> {
	const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
	try {
		const img = new Image();
		img.src = url;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = WIDTH;
		// a page can be endlessly high; only its top is shown
		c.height = Math.max(1, Math.round(WIDTH * Math.min(2, height / width)));
		const cx = c.getContext('2d')!;
		cx.fillStyle = '#fff';
		cx.fillRect(0, 0, c.width, c.height);
		cx.drawImage(img, 0, 0, WIDTH, (WIDTH * height) / width);
		for (const quality of [0.85, 0.5, 0.2]) {
			const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/webp', quality));
			if (b && b.size <= MAX) return b;
		}
		return null;
	} finally {
		URL.revokeObjectURL(url);
	}
}
