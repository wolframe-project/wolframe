// The repository with all documents of the user, or with `?team=` of a team. Who may do what is decided in `way()`.
import { join, leave, show } from '#lib/server/git/act.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => show(event);
export const POST: RequestHandler = (event) => join(event);
export const DELETE: RequestHandler = (event) => leave(event);
