// Find and replace, above the source.
import {
	closeSearchPanel,
	findNext,
	findPrevious,
	getSearchQuery,
	openSearchPanel,
	replaceAll,
	replaceNext,
	search,
	SearchQuery,
	selectNextOccurrence,
	setSearchQuery
} from '@codemirror/search';
import { EditorView, keymap, runScopeHandlers, type Panel } from '@codemirror/view';

const icon = (d: string) =>
	`<svg viewBox="0 0 24 24" aria-hidden="true" class="size-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const FIELD =
	'mr-1 h-7.5 w-65 min-w-0 rounded-[7px] bg-muted px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring placeholder:text-muted-foreground';
const BUTTON =
	'grid h-7.5 min-w-7.5 place-items-center rounded-[7px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:text-foreground';

function panel(view: EditorView): Panel {
	const dom = document.createElement('div');
	dom.setAttribute('role', 'search');
	dom.className = 'flex flex-col gap-1.5 py-2 pr-2.5 pl-4 font-sans text-[13px]';
	const row = () => {
		const r = document.createElement('div');
		r.className = 'flex items-center gap-1';
		dom.append(r);
		return r;
	};
	const field = (label: string, placeholder: string) => {
		const i = document.createElement('input');
		Object.assign(i, { className: FIELD, placeholder, oninput: () => commit() });
		i.setAttribute('aria-label', label);
		return i;
	};
	const button = (label: string, html: string, run: () => unknown, more = '') => {
		const b = document.createElement('button');
		Object.assign(b, { type: 'button', innerHTML: html, className: `${BUTTON} ${more}` });
		b.onclick = run;
		if (html !== label) {
			b.title = label;
			b.setAttribute('aria-label', label);
		}
		return b;
	};
	const toggle = (label: string, text: string) => {
		const b = button(label, text, () => {
			b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
			commit();
		});
		b.classList.add('font-mono', 'text-xs');
		b.setAttribute('aria-pressed', 'false');
		return b;
	};
	const what = field('Find', 'Find');
	what.setAttribute('main-field', 'true');
	const by = field('Replace with', 'Replace with');
	const exact = toggle('Match case', 'Aa');
	const regexp = toggle('Regular expression', '.*');
	const space = document.createElement('span');
	space.className = 'flex-1';
	row().append(
		what,
		button('Previous', icon('m18 15-6-6-6 6'), () => findPrevious(view)),
		button('Next', icon('m6 9 6 6 6-6'), () => findNext(view)),
		exact,
		regexp,
		space,
		button('Close', icon('M18 6 6 18M6 6l12 12'), () => (closeSearchPanel(view), view.focus()))
	);
	if (!view.state.readOnly)
		row().append(
			by,
			button('Replace', 'Replace', () => replaceNext(view), 'px-3 font-medium'),
			button('Replace all', 'Replace all', () => replaceAll(view), 'px-3 font-medium')
		);

	const pressed = (b: Element) => b.getAttribute('aria-pressed') === 'true';
	function commit() {
		const query = new SearchQuery({
			search: what.value,
			replace: by.value,
			caseSensitive: pressed(exact),
			regexp: pressed(regexp),
			literal: !pressed(regexp)
		});
		if (!query.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(query) });
	}
	function show(q: SearchQuery) {
		what.value = q.search;
		by.value = q.replace;
		exact.setAttribute('aria-pressed', String(q.caseSensitive));
		regexp.setAttribute('aria-pressed', String(q.regexp));
	}
	show(getSearchQuery(view.state));
	dom.onkeydown = (e) => {
		if (runScopeHandlers(view, e, 'search-panel')) e.preventDefault();
		else if (e.key === 'Enter' && e.target === what) {
			e.preventDefault();
			(e.shiftKey ? findPrevious : findNext)(view);
		} else if (e.key === 'Enter' && e.target === by) {
			e.preventDefault();
			replaceNext(view);
		}
	};
	return {
		dom,
		top: true,
		mount: () => what.select(),
		update: (u) => {
			for (const tr of u.transactions)
				for (const e of tr.effects)
					if (e.is(setSearchQuery) && !dom.contains(document.activeElement)) show(e.value);
		}
	};
}

const scope = 'editor search-panel';
export const find = [
	search({ top: true, createPanel: panel }),
	keymap.of([
		{ key: 'Mod-f', run: openSearchPanel, scope },
		{ key: 'F3', run: findNext, shift: findPrevious, scope, preventDefault: true },
		{ key: 'Mod-g', run: findNext, shift: findPrevious, scope, preventDefault: true },
		{ key: 'Escape', run: closeSearchPanel, scope },
		{ key: 'Mod-d', run: selectNextOccurrence, preventDefault: true }
	])
];
