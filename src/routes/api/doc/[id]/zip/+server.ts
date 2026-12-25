import { need } from '#lib/server/access.ts';
import { withPackages } from '#lib/bundle.ts';
import { filesOf, info, packed } from '#lib/server/docs.ts';
import { ownFiles } from '#lib/server/own.ts';
import { zip } from '#lib/zip.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const user = need(event, 'read');
	const { id } = event.params;
	const { title, main } = info(user, id)!;
	const { files } = await withPackages(
		packed(id),
		filesOf(id).find((f) => f.id === main)?.path ?? 'main.typ',
		(name, version) => ownFiles(user, name, version, { doc: id })
	);
	const name = encodeURIComponent(title.replace(/[\\/:*?"<>|]/g, '-').toWellFormed());
	return new Response(zip(files) as Uint8Array<ArrayBuffer>, {
		headers: {
			'content-type': 'application/zip',
			// ' ( ) would end or confuse the value
			'content-disposition': `attachment; filename="document.zip"; filename*=UTF-8''${name.replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}.zip`,
			'cache-control': 'no-store'
		}
	});
};
