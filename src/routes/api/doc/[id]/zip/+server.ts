import { need } from '#lib/server/access.ts';
import { info, packed } from '#lib/server/docs.ts';
import { zip } from '#lib/zip.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	const user = need(event, 'read');
	const { id } = event.params;
	const name = encodeURIComponent(
		info(user, id)!
			.title.replace(/[\\/:*?"<>|]/g, '-')
			.toWellFormed()
	);
	return new Response(zip(packed(id)) as Uint8Array<ArrayBuffer>, {
		headers: {
			'content-type': 'application/zip',
			// ' ( ) would end or confuse the value
			'content-disposition': `attachment; filename="document.zip"; filename*=UTF-8''${name.replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}.zip`,
			'cache-control': 'no-store'
		}
	});
};
