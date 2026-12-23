import { cached } from '#lib/server/http.ts';
import { index } from '#lib/server/packages.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => cached(async () => Response.json(await index()), 3600);
