import { expect, test } from 'bun:test';
import * as Y from 'yjs';
import {
	add,
	bring,
	entry,
	keyFor,
	readBib,
	readYaml,
	sources,
	type Source
} from '../src/lib/bib.ts';
import { addText, files } from '../src/lib/project.ts';
import { Steps } from '../src/lib/steps.ts';

const none: Source = {
	type: '',
	title: '',
	authors: [],
	year: '',
	within: '',
	publisher: '',
	volume: '',
	issue: '',
	pages: '',
	doi: '',
	isbn: ''
};
const crank: Source = {
	...none,
	type: 'journal-article',
	title: 'A method for DNA & heat, 100% {sure}',
	authors: [
		{ family: 'Crank', given: 'J.' },
		{ family: 'Nicolson', given: 'P.' },
		{ family: 'The ACME Group', given: '' }
	],
	year: '1947',
	within: 'Proceedings',
	volume: '43',
	issue: '1',
	pages: '50-67',
	doi: '10.1017/S0305004100023197'
};
const make = (all: Record<string, string>) => {
	const doc = new Y.Doc();
	for (const [p, t] of Object.entries(all)) addText(doc, p, t);
	return doc;
};
const id = (doc: Y.Doc, path: string) => files(doc).find((f) => f.path === path)!.id;

test('an entry, and read again', () => {
	const text = entry(crank, 'crank1947');
	expect(text).toBe(`@article{crank1947,
  author = {Crank, J. and Nicolson, P. and {The ACME Group}},
  title = {A method for {DNA} \\& heat, 100\\% \\{sure\\}},
  journal = {Proceedings},
  year = {1947},
  volume = {43},
  number = {1},
  pages = {50--67},
  doi = {10.1017/S0305004100023197},
}
`);
	expect(readBib(text)).toEqual([
		{
			key: 'crank1947',
			title: 'A method for DNA & heat, 100% {sure}',
			authors: 'Crank, Nicolson, The ACME Group',
			year: '1947',
			within: 'Proceedings',
			doi: '10.1017/s0305004100023197'
		}
	]);
});
test('nothing of a source can end the entry', () => {
	for (const bad of [
		'}',
		'{',
		'\\',
		'}}\n@book{x,',
		'"',
		'@a{b,',
		'\\}',
		'a\\',
		'%',
		'$x',
		'#',
		'},'
	]) {
		const s = {
			...none,
			type: bad,
			title: `T${bad}`,
			authors: [{ family: `F${bad}`, given: `G${bad}` }],
			within: bad,
			publisher: bad,
			pages: bad,
			year: bad,
			doi: `10.1/${bad}`,
			isbn: bad
		};
		const text = entry(s, 'k') + entry(crank, 'next');
		const all = readBib(text);
		expect(all.map((e) => e.key)).toEqual(['k', 'next']);
		expect(all[0].title).toBe(`T${bad}`.replace(/\s+/g, ' '));
	}
});
test('names with small words stay whole', () => {
	const text = (family: string) =>
		entry({ ...none, title: 'T', authors: [{ family, given: 'G' }] }, 'k');
	expect(text('van der Berg')).toContain('author = {van der Berg, G}');
	expect(text('Garcia y Vega')).toContain('author = {{Garcia y Vega}, G}');
	expect(readBib(text('da silva'))[0].authors).toBe('da silva');
});
test('keys', () => {
	const of = (family: string, year: string, ...taken: string[]) =>
		keyFor(
			{ ...none, title: 'On the Theory', authors: [{ family, given: '' }], year },
			new Set(taken)
		);
	expect(of('Turing', '1937')).toBe('turing1937');
	expect(of('Turing', '1937', 'turing1937')).toBe('turing1937a');
	expect(of('Turing', '1937', 'turing1937', 'turing1937a')).toBe('turing1937b');
	expect(of('Müller-Großmann', '2020')).toBe('mullergrossmann2020');
	expect(of('李', '')).toBe('theory');
	expect(keyFor({ ...none, title: '李' }, new Set())).toBe('source');
});
test('reads what others write', () => {
	const [a, b, c] = readBib(`
% a comment
@comment{x, title = {no}}
@string{mit = {MIT Press}}
@Book { knuth:84 ,
  author = "Donald E. Knuth and M{\\"u}ller, Hans",
  TITLE = {The {\\TeX}book, \\'{e}t\\'e {\\ss} \\c{c}},
  year = 1984, publisher = mit # { and} # " Co",
  doi = {https://doi.org/10.1000/ABC}
}
@misc{b, title={x}, date = {2020-05-01}, editor={Gra\\ss, A}}@article(c, title = {Last)
`);
	expect(a).toEqual({
		key: 'knuth:84',
		title: 'The book, été ß ç',
		authors: 'Knuth, Müller',
		year: '1984',
		within: 'mit and Co',
		doi: '10.1000/abc'
	});
	expect([b.key, b.year, b.authors]).toEqual(['b', '2020', 'Graß']);
	expect(c.key).toBe('c');
	expect(readBib('@book{x')).toEqual([]);
	expect(readBib('@book{x, title = {never')).toHaveLength(1);
});
test('Hayagriva', () => {
	const text = `# mine
harry:
    type: Book
    title: "Harry Potter"
    author: ["Rowling, J. K.", "Doe, J."]
    date: 1997-06
other:
    title: no type
`;
	expect(readYaml(text)).toEqual([
		{
			key: 'harry',
			title: 'Harry Potter',
			authors: 'Rowling, Doe',
			year: '1997',
			within: '',
			doi: ''
		}
	]);
	const doc = make({ 'main.typ': '#bibliography("a.yml")', 'a.yml': text, 'b.yml': text });
	expect(sources(files(doc))).toHaveLength(1);
	expect(add(files(doc), id(doc, 'main.typ'), crank)).toEqual({
		reason: 'The sources are in a.yml, where they can’t be added yet'
	});
});
const all = (doc: Y.Doc) => Object.fromEntries(files(doc).map((f) => [f.path, f.text!.toString()]));
/** Adds it, and cites it at a place in the main file. */
function cite(doc: Y.Doc, s: Source, at?: number) {
	const r = add(files(doc), id(doc, 'main.typ'), s);
	if ('reason' in r) throw new Error(r.reason);
	const text = at === undefined ? [] : [{ path: '/main.typ', from: at, to: at, text: `@${r.key}` }];
	const steps = new Steps(doc, new Map());
	const { run, ground } = bring(doc, r, text);
	steps.add(run, '', ground);
	return steps;
}
const turing = {
	...crank,
	doi: '10.1/t',
	year: '1937',
	authors: [{ family: 'Turing', given: 'A' }]
};

test('adding: a new file and the bibliography, and all of it back', () => {
	const doc = make({ 'main.typ': 'Text ' });
	// (at the very end: before the bibliography)
	const steps = cite(doc, crank, 5);
	expect(all(doc)).toEqual({
		'main.typ': 'Text @crank1947\n\n#bibliography("refs.bib")\n',
		'refs.bib': entry(crank, 'crank1947')
	});
	steps.back();
	expect(all(doc)).toEqual({ 'main.typ': 'Text ' });
});
test('adding: what somebody else added stays when it is taken back', () => {
	const doc = make({ 'main.typ': 'Text ' });
	const steps = cite(doc, crank, 5);
	cite(doc, turing, 0);
	steps.back();
	expect(readBib(all(doc)['refs.bib']).map((e) => e.key)).toEqual(['turing1937']);
	expect(all(doc)['main.typ']).toBe('@turing1937Text \n\n#bibliography("refs.bib")\n');
});
test('adding: into the file that is used, never twice', () => {
	const doc = make({
		'a.bib': '@book{crank1947, title={x}}',
		'z/refs.bib': '@book{y, title={y}}\n',
		'main.typ': '#show: t.with(bibliography("z/refs.bib"))'
	});
	const before = all(doc);
	const steps = cite(doc, crank);
	expect(sources(files(doc)).map((e) => e.key)).toEqual(['crank1947', 'y', 'crank1947a']);
	expect(all(doc)['main.typ']).toBe(before['main.typ']);
	const again = add(files(doc), id(doc, 'main.typ'), { ...crank, doi: crank.doi.toLowerCase() });
	expect(again).toEqual({ key: 'crank1947a', path: '', entry: '', call: null });
	steps.back();
	expect(all(doc)).toEqual(before);
});
test('adding: into the file the bibliography names, also if it isn’t there yet', () => {
	const doc = make({ 'main.typ': '#bibliography("my.bib")', 'other.bib': '' });
	cite(doc, crank);
	expect(Object.keys(all(doc))).toEqual(['main.typ', 'my.bib', 'other.bib']);
	const comment = make({ 'main.typ': '// #bibliography("my.bib")\nhttps://x.org' });
	cite(comment, crank);
	expect(all(comment)['main.typ']).toContain('\n\n#bibliography("refs.bib")\n');
});
test('a type like a built-in name is just another type', () => {
	expect(entry({ ...crank, type: 'constructor' }, 'k')).toStartWith('@misc{k,');
	expect(readBib('@book{k, title={a \\constructor{} b}}')[0].title).toBe('a b');
});
