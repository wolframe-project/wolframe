// What browser and server both know about Git (`server/git/`).

export type GitFile = {
	path: string;
	kind: 'new' | 'changed' | 'deleted' | 'renamed' | 'replaced';
	/** The path before, of a renamed one. */
	was?: string;
	/** Both sides have changed it, in different places. */
	together?: true;
};
export type GitCommit = {
	id: string;
	message: string;
	who: string;
	at: string;
	pushed: boolean;
};
/** One document in a repository with all of them. */
export type GitDoc = {
	doc: string;
	title: string;
	/** `gone`: deleted for good, or not in this repository any more. */
	kind: 'new' | 'changed' | 'title' | 'gone';
	files: number;
};
export type GitRepo = {
	/** "markus/heat-thesis" */
	name: string;
	/** "GitHub", or the server's name. */
	site: string;
	web: string | null;
	/** The page for adding keys, where it is known. */
	keys: string | null;
	key: string;
	/** The connection was tested. */
	ready: boolean;
	/** The server's, if somebody has to compare it first. */
	fingerprint: string | null;
	/** With all documents of an owner; of a single one this is its folder there. */
	shared: boolean;
	folder: string | null;
};
export type GitState = {
	repo: GitRepo;
	/** Not committed yet: of one document, or of all. */
	files: GitFile[];
	docs: GitDoc[];
	/** The title has changed: its folder moves with the next commit. */
	title: boolean;
	/** Files that aren't committed: their name starts with a dot, they are too large, or there is
	 *  something else in the repository under their name. */
	left: string[];
	/** Commits that only one side has. */
	ahead: number;
	aheadDocs: number;
	behind: number;
	behindBy: string[];
	/** When somebody last looked there. */
	looked: string | null;
	log: GitCommit[];
	/** Is something running? */
	busy: GitDoing | null;
};
export type GitDoing = 'commit' | 'push' | 'pull' | 'look' | 'test';

export type Choice = 'ours' | 'theirs' | 'both';
/** Where both sides have changed the same thing. */
export type GitPlace = {
	/** The same as long as both sides say the same there. */
	key: string;
	doc: string;
	title: string;
	path: string;
	/** Who changed it there, and when. */
	who: string;
	at: string;
	choice: Choice | null;
} & (
	| {
			kind: 'text';
			line: number;
			ours: string;
			theirs: string;
			/** Some lines around it. */
			before: string;
			after: string;
	  }
	/** One side has deleted it (null), the other changed it. A text is null for pictures. */
	| {
			kind: 'deleted';
			by: 'ours' | 'theirs';
			text: string | null;
			was: string | null;
			size: number;
			/** Of a picture: its hash here (`by` is `theirs`), or Git's name for it. */
			blob: string | null;
	  }
	/** Two pictures, or other files that can't be merged: a hash here, and Git's name for theirs. */
	| {
			kind: 'file';
			ours: string | null;
			theirs: string;
			oursSize: number;
			theirsSize: number;
	  }
);
export type GitPull = {
	/** The commit it is about: what is confirmed is what was shown. */
	at: string;
	commits: GitCommit[];
	changes: { doc: string; title: string; files: GitFile[] }[];
	places: GitPlace[];
	/** Files that stay only in the repository. */
	left: string[];
	done: boolean;
};

/** What `/api/doc/<id>/git` says; without `id` for all documents of the user or a team. */
export type GitAnswer = {
	state: GitState | null;
	/** It is being connected: the key is made, but not tested. */
	pending: GitRepo | null;
	/** May connect and disconnect. */
	owner: boolean;
};
/** Only for the button. */
export type GitDot = { connected: boolean; waits: boolean; owner: boolean };
/** Something that may take longer than one request. */
export type GitJob<T = unknown> = {
	job: string;
	what: GitDoing;
	done: boolean;
	result?: T;
	failed?: { message: string; fault: string };
};
