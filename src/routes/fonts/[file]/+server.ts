import { cachedFile } from '#lib/server/http.ts';
import { font } from '#lib/server/packages.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => cachedFile(font(params.file));
