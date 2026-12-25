// A document as a ZIP, with the packages of our own that it imports.
import { withPackages } from '#lib/bundle.ts';
import { zip } from '#lib/zip.ts';
import { filesOf, info, packed } from './docs.ts';
import { ownFiles } from './own.ts';

/** As this user gets it, who has to be able to open it. */
export async function download(user: string, id: string): Promise<Response> {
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
}
