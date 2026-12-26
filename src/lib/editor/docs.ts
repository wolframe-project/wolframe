// Documentation as elements. It is written by co-writers and packages: only ever put in as text.
import { mac } from '../keys.ts';
import type { Block, Doc, Inline, Param, Target } from '../core/types.ts';

const KEY = mac ? 'Cmd' : 'Ctrl';

type Goto = (path: string, at: number, word: string) => void;

export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className = '',
	...children: (Node | string)[]
) {
	const e = document.createElement(tag);
	if (className) e.className = className;
	e.append(...children);
	return e;
}
const web = (url: string, ...children: (Node | string)[]) => {
	const a = el('a', '', ...children);
	Object.assign(a, { href: url, target: '_blank', rel: 'noopener noreferrer' });
	return a;
};

const inline = (all: Inline[], goto: Goto): (Node | string)[] =>
	all.map((i) => {
		if (i.kind === 'text') return i.text;
		if (i.kind === 'code') return el('code', '', i.text);
		const inside = inline(i.inline, goto);
		if (i.kind === 'strong') return el('b', '', ...inside);
		if (i.kind === 'emph') return el('i', '', ...inside);
		if (i.url) return web(i.url, ...inside);
		if (!i.at) return el('span', '', ...inside);
		return button(i.at, goto, ...inside);
	});
function button(at: Target, goto: Goto, ...children: (Node | string)[]) {
	const b = el('button', '', ...children);
	b.type = 'button';
	b.onclick = () => goto(at.path, at.from, '');
	return b;
}
const blocks = (all: Block[], goto: Goto) =>
	all.map((b) => {
		if (b.kind === 'code') return el('pre', '', b.text);
		const inside = inline(b.inline, goto);
		if (b.kind === 'heading') return el('h4', '', ...inside);
		return b.kind === 'item' ? el('p', 'cm-doc-item', ...inside) : el('p', '', ...inside);
	});

/** A default in the colours it has in the source. */
function value(text: string) {
	const kind = /^"/.test(text)
		? 'typ-str'
		: /^-?[\d.]+[a-z%]*$/.test(text)
			? 'typ-num'
			: /^(none|auto|true|false)$/.test(text)
				? 'typ-key'
				: '';
	return kind ? el('span', kind, text) : text;
}
const nameIn = (p: Param) => (p.variadic ? '..' : '') + (p.name || '_');

/** `note(body, title: "Note") → content`; `mark` stands out, and is never left out. */
export function signature(doc: Doc, mark?: number | null, most = 5): HTMLElement {
	const line = el('div', 'cm-doc-sig', el('span', 'typ-func', doc.name));
	const params = doc.params;
	if (params) {
		const near = params.length <= most ? 0 : Math.max(0, (mark ?? 0) - most + 2);
		const shown = params.slice(near, near + most);
		line.append('(', near ? '…, ' : '');
		shown.forEach((p, i) => {
			const known = p.named && p.default ? p.default : '';
			const name = nameIn(p) + (known && ': ');
			line.append(i ? ', ' : '');
			if (near + i === mark) line.append(el('b', '', name + known));
			// (in the hint only the marked one stands out)
			else line.append(name, mark === undefined ? value(known) : known);
		});
		line.append(near + most < params.length ? ', …)' : ')');
	}
	if (doc.returns.length) line.append((params ? ' → ' : ': ') + doc.returns.join(' | '));
	return line;
}

/** `str | none · default "Note"` */
function about(p: Param) {
	const out: (Node | string)[] = p.types.length ? [p.types.join(' | ')] : [];
	if (p.default !== null || p.required) {
		if (out.length) out.push(' · ');
		if (p.default !== null) out.push('default ', value(p.default));
		else out.push('required');
	}
	return out;
}

/** Everything about it. `value`: what a variable is. */
export function docs(doc: Doc, value: string, goto: Goto): HTMLElement {
	const text = el('div', 'cm-doc-text', ...blocks(doc.docs, goto));
	if (value) text.append(el('pre', '', value));
	if (doc.params?.length) {
		const list = el('div', 'cm-doc-params');
		for (const p of doc.params) {
			const says = el('div', '', ...blocks(p.docs, goto));
			const kind = about(p);
			if (kind.length) says.append(el('small', '', ...kind));
			list.append(el('b', '', nameIn(p)), says);
		}
		text.append(el('h4', '', 'Parameters'), list);
	}
	const all = el('div', 'cm-doc', signature(doc));
	if (text.childNodes.length) all.append(text);
	if (doc.url) {
		all.append(el('div', 'cm-doc-foot', web(doc.url, `${doc.name} in Typst’s documentation ↗`)));
	} else if (doc.at) {
		const [, pkg] = /^(@[^/]+\/[^/]+)\//.exec(doc.at.path) ?? [];
		const where = pkg ?? doc.at.path.slice(1);
		// packages from Typst Universe can't be opened
		const foreign = pkg?.startsWith('@preview/');
		const name = foreign ? where : button(doc.at, goto, where);
		all.append(el('div', 'cm-doc-foot', 'From ', name));
		if (!foreign) all.lastChild!.appendChild(new Text(`, ${KEY}+click goes there`));
	}
	return all;
}
