import { act, ask } from '#lib/server/git/act.ts';
import type { RequestHandler } from './$types';

/** `job` or `file`. */
export const GET: RequestHandler = (event) => ask(event);
/** `test`, `look`, `commit`, `push` or `pull`. */
export const POST: RequestHandler = (event) => act(event);
