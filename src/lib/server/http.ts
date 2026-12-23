import { error } from '@sveltejs/kit';

const MB = 2 ** 20;
export const MAX_UPDATE = 20 * MB;
export const MAX_BLOB = 50 * MB;

/** The raw request body, at most `max` bytes. (The server as a whole refuses more than
 *  `maxRequestBodySize` in vite.config.ts.) */
export async function body(request: Request, max: number): Promise<Uint8Array> {
	if (Number(request.headers.get('content-length')) > max) error(413, 'Too large');
	const bytes = new Uint8Array(await request.arrayBuffer());
	if (bytes.length > max) error(413, 'Too large');
	return bytes;
}

/** The JSON object in the body; no body counts as an empty one. */
export async function object(request: Request): Promise<Record<string, unknown>> {
	const text = await request.text();
	try {
		const v = text ? JSON.parse(text) : {};
		if (v && typeof v === 'object' && !Array.isArray(v)) return v;
	} catch {
		// said below
	}
	error(400, 'Not a JSON object');
}

/** The title in a request: a line of text, or `or` if there is none. */
export function title(v: unknown, or: string): string {
	if (v === undefined) return or;
	if (typeof v !== 'string') error(400, 'Not a title');
	return v.replace(/\s+/g, ' ').trim().slice(0, 200) || or;
}
