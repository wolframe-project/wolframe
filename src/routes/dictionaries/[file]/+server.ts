import { cachedFile } from '#lib/server/http.ts';
import { dictionary } from '#lib/server/packages.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => cachedFile(dictionary(params.file));
