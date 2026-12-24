import { error } from '@sveltejs/kit';
import { cachedFile, FOREVER } from '#lib/server/http.ts';
import { NAME, VERSION } from '#lib/server/manifest.ts';
import { archive } from '#lib/server/own.ts';
import { packageFile } from '#lib/server/packages.ts';
import { zip } from '#lib/zip.ts';
import type { RequestHandler } from './$types';

const OWN = new RegExp(`^(${NAME})-(${VERSION})\\.(tar\\.gz|zip)$`);

export const GET: RequestHandler = async ({ params, locals, request }) => {
	if (params.ns !== 'wolframe') return cachedFile(packageFile(params.ns, params.file));
	const [, name, version, kind] = OWN.exec(params.file) ?? error(404, 'Not found');
	const found = archive(locals.user.name, name, version) ?? error(404, 'Not found');
	const headers: Record<string, string> = found.live
		? // the document as it is now: an open one asks every few seconds whether this has changed
			{ 'cache-control': 'no-store', 'x-working-copy': found.live }
		: { 'cache-control': `private, max-age=${FOREVER}` };
	if (kind === 'zip') {
		headers['content-type'] = 'application/zip';
		headers['content-disposition'] = `attachment; filename="${params.file}"`;
	} else headers['content-type'] = 'application/octet-stream';
	if (request.method === 'HEAD') return new Response(null, { headers });
	// as a folder, the ZIP goes where Typst keeps local packages
	const bytes =
		kind === 'zip'
			? zip(
					(await found.files()).map((f) => ({
						...f,
						path: `wolframe/${name}/${version}/${f.path}`
					}))
				)
			: await found.bytes();
	return new Response(bytes as Uint8Array<ArrayBuffer>, { headers });
};
