// How long a talk took, slide by slide. A run belongs to who gave the talk: nobody else sees it, not
// even the document's owner.
import { type Run, readRun } from '#lib/times.ts';
import { db } from './db.ts';

/** So many of a user are kept for a document, the newest. */
export const KEPT = 50;

export function runs(doc: string, user: string): Run[] {
	return db
		.query<{ id: string; at: string; data: string }, [string, string]>(
			'SELECT id, at, data FROM runs WHERE doc = ? AND user = ? ORDER BY at DESC, id'
		)
		.all(doc, user)
		.map(({ id, at, data }) => ({ id, at, ...JSON.parse(data) }));
}

/** False if it isn't one. The same one may come twice: the browser sends it again when it got no
 *  answer, and more of it when the talk went on after a reload. */
export function addRun(doc: string, user: string, sent: unknown): boolean {
	const run = readRun(sent);
	if (!run) return false;
	const { id, at, planned, slides } = run;
	const seconds = slides.reduce((sum, s) => sum + s.seconds, 0);
	db.transaction(() => {
		db.run(
			`INSERT INTO runs (id, doc, user, at, seconds, data) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT (id) DO UPDATE SET seconds = excluded.seconds, data = excluded.data
				WHERE doc = excluded.doc AND user = excluded.user AND excluded.seconds > seconds`,
			[id, doc, user, at, seconds, JSON.stringify({ planned, slides })]
		);
		db.run(
			`DELETE FROM runs WHERE doc = $doc AND user = $user AND id NOT IN
				(SELECT id FROM runs WHERE doc = $doc AND user = $user ORDER BY at DESC, id LIMIT ${KEPT})`,
			{ $doc: doc, $user: user } as never
		);
	})();
	return true;
}

export const removeRun = (doc: string, user: string, id: string) =>
	db.run('DELETE FROM runs WHERE id = ? AND doc = ? AND user = ?', [id, doc, user]);
