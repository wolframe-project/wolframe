import { need } from '#lib/server/access.ts';
import { download } from '#lib/server/download.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => download(need(event, 'read'), event.params.id);
