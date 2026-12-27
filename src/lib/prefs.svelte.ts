// What this browser remembers about the look of things.
const KEY = 'wolframe:prefs';
const standard = {
	files: true,
	preview: true,
	/** The headings, below the files. */
	outline: true,
	/** Words that are spelt wrong are marked. */
	spelling: true,
	/** In pixels. */
	filesWidth: 240,
	/** Share of the window. */
	previewWidth: 0.41,
	/** The preview shows where the cursor is. */
	follow: false,
	/** Pages are dark too while the app is dark. */
	darkPages: false,
	/** The tour of the editor was offered: taken, or not wanted. */
	toured: false,
	/** Of the notes in the presenter's window, in pixels. */
	notesSize: 20,
	/** With what the times of a talk are compared. */
	compare: 'average' as 'last' | 'average' | 'nothing',
	sort: 'edited' as 'edited' | 'title'
};

function kept(): Partial<typeof standard> {
	try {
		const all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
		return Object.fromEntries(
			Object.entries(standard).flatMap(([k, v]) =>
				typeof all[k] === typeof v ? [[k, all[k]]] : []
			)
		);
	} catch {
		return {};
	}
}

export const prefs = $state({ ...standard, ...kept() });

// one answer to the offer is enough, however many tabs are open
globalThis.window?.addEventListener('storage', (e: StorageEvent) => {
	if (e.key === KEY && kept().toured) prefs.toured = true;
});

export function remember(change: Partial<typeof standard>) {
	Object.assign(prefs, change);
	try {
		// (another tab may have changed something else)
		localStorage.setItem(KEY, JSON.stringify({ ...standard, ...kept(), ...change }));
	} catch {
		// not allowed to keep anything: it holds until the tab is closed
	}
}
