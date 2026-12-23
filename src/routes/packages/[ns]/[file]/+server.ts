import { cachedFile } from '#lib/server/http.ts';
import { packageFile } from '#lib/server/packages.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => cachedFile(packageFile(params.ns, params.file));
