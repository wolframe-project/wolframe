import './setup.ts';
import { describe, expect, test } from 'bun:test';
import { meet, said, two, wait, type Person } from './table-peers.ts';

const TABLE =
	'#table(\n  columns: 2,\n  [Copper], [a],\n  [Steel], [b],\n  [Glass], [c],\n)\nend\n';
/** Everything is written, read and known to both. */
async function calm(a: Person, b: Person) {
	for (let i = 0; i < 3; i++) {
		await wait(15 + 4 * Math.max(a.delay, b.delay));
		meet(a, b);
	}
	await wait(15 + 4 * Math.max(a.delay, b.delay));
	expect(a.now).toBe(b.now);
}
const row = (y: number) => () => y;

describe('two in one table', () => {
	test('a row above the cell one writes in', async () => {
		const [a, b] = two(TABLE);
		a.open('Steel');
		b.open('Steel');
		a.key(' one two');
		await calm(a, b);
		await b.t.addRow(row(1), false);
		await calm(a, b);
		a.key(' three');
		await calm(a, b);
		expect(a.now).toContain('[], [],\n  [Steel one two three], [b],');
		expect(said).toEqual([]);
	});

	test('a row above a cell that isn’t complete', async () => {
		const [a, b] = two(TABLE);
		a.open('Steel');
		b.open('Copper');
		a.key(' #emph[x');
		await calm(a, b);
		await b.t.addRow(row(1), false);
		await calm(a, b);
		a.key(']');
		await calm(a, b);
		expect(a.now).toContain('[], [],\n  [Steel #emph[x]], [b],');
	});

	test('the row is removed: nothing gets into another', async () => {
		const [a, b] = two(TABLE);
		a.open('Copper');
		b.open('Glass');
		a.key(' #emph[half');
		await calm(a, b);
		await b.t.removeRow(row(0));
		await calm(a, b);
		expect(said).toEqual(['The cell with “Copper #emph[half” isn’t there any more']);
		a.t.type('Steel]');
		await calm(a, b);
		expect(a.now).toBe(TABLE.replace('  [Copper], [a],\n', ''));
	});

	test('… also when all of it had been written', async () => {
		const [a, b] = two(TABLE);
		a.open('Copper');
		b.open('Glass');
		a.key('!');
		await calm(a, b);
		await b.t.removeRow(row(0));
		await calm(a, b);
		expect(a.t.away).toBe(true);
		expect(said).toEqual(['The cell with “Copper!” isn’t there any more']);
		a.t.type('Steello');
		await calm(a, b);
		expect(a.now).not.toContain('lo');
		// until one chooses a cell again
		a.t.select({ x: 0, y: 0 });
		a.key('!');
		await calm(a, b);
		expect(a.now).toContain('[Steel!]');
	});

	test('the row is moved: one stays in its cell', async () => {
		const [a, b] = two(TABLE);
		a.open('Steel');
		b.open('Steel');
		a.key(' #emph[');
		await calm(a, b);
		await b.t.move('y', row(1), row(0));
		await calm(a, b);
		expect(a.t.at).toEqual({ x: 0, y: 0 });
		a.key('x]');
		await calm(a, b);
		expect(a.now).toContain('[Steel #emph[x]], [b],\n  [Copper], [a],');
		await b.t.move('x', row(0), row(1));
		await calm(a, b);
		a.key('!');
		await calm(a, b);
		expect(a.now).toContain('[b], [Steel #emph[x]!],');
		expect(said).toEqual([]);
	});

	test('a header, and a space before the text', async () => {
		const [a, b] = two(TABLE);
		a.open('Copper');
		b.open('Copper');
		a.key(' #emph[');
		await calm(a, b);
		await b.t.header(true);
		await calm(a, b);
		b.text.insert(b.now.indexOf('Copper'), ' ');
		await calm(a, b);
		a.key('x]');
		await calm(a, b);
		expect(a.now).toContain('table.header([ Copper #emph[x]], [a])');
		expect(said).toEqual([]);
	});

	test('undo takes back only one’s own, and says nothing', async () => {
		const [a, b] = two(TABLE);
		a.open('Copper');
		b.open('Glass');
		await a.t.addRow(row(0), true);
		b.key('!');
		await calm(a, b);
		a.t.undo();
		await calm(a, b);
		expect(a.now).toBe(TABLE.replace('Glass', 'Glass!'));
		expect(said).toEqual([]);
		expect(a.t.away).toBe(false);
	});
});

describe('while the compiler is still reading', () => {
	test.each([5, 10, 30])('%i letters above, and on to another cell', async (n) => {
		const [a, b] = two(`x\n${TABLE}`);
		a.delay = 40;
		a.open('Copper');
		b.text.insert(0, 'y'.repeat(n));
		meet(a, b);
		a.t.select({ x: 1, y: 1 });
		a.key('X');
		await calm(a, b);
		expect(a.now).toBe(`${'y'.repeat(n)}x\n${TABLE.replace('[b]', '[bX]')}`);
		expect(said).toEqual([]);
	});

	test('going through the cells while somebody writes', async () => {
		const [a, b] = two(`x\n${TABLE}`);
		a.delay = 15;
		a.open('Copper');
		for (const [x, y] of [
			[0, 0],
			[1, 0],
			[0, 1],
			[1, 1],
			[0, 2],
			[1, 2]
		]) {
			b.text.insert(1, 'yy');
			meet(a, b);
			a.t.select({ x, y });
			for (const letter of '123') {
				a.key(letter);
				await wait(4);
				b.text.insert(1, 'y');
				meet(a, b);
			}
		}
		await calm(a, b);
		for (const word of ['Copper', 'a', 'Steel', 'b', 'Glass', 'c'])
			expect(a.now).toContain(`[${word}123]`);
		expect(said).toEqual([]);
	});

	test('one’s own undo, and on to another cell', async () => {
		const [a, b] = two(TABLE);
		a.delay = 30;
		a.open('Copper');
		a.key(' and more');
		await calm(a, b);
		a.t.undo();
		await wait(5);
		a.t.select({ x: 1, y: 2 });
		a.key('X');
		await calm(a, b);
		expect(a.now).toBe(TABLE.replace('[c]', '[cX]'));
	});
});

describe('closing', () => {
	test('while there is an error in the table: nothing is lost silently', async () => {
		const [a, b] = two(TABLE);
		a.open('Copper');
		b.text.insert(b.now.indexOf('b]'), '#f((');
		await calm(a, b);
		expect(a.t.trouble).toBe('error');
		a.key(' a whole sentence');
		await wait(10);
		expect(a.t.leave()).toBe(false);
		expect(a.t.leave()).toBe(true);
		a.t.close();
		await wait(20);
		expect(said).toEqual([
			'Not in the document, there was an error in the table: “Copper a whole sentence”'
		]);
	});

	test('right after the last letter', async () => {
		const [a, b] = two(TABLE);
		a.delay = 20;
		a.open('Copper');
		a.key('!');
		expect(a.t.leave()).toBe(true);
		a.t.close();
		await calm(a, b);
		expect(a.now).toContain('[Copper!]');
		expect(said).toEqual([]);
	});
});

test('a row of a merged cell is removed, something half in it', async () => {
	const [a, b] = two(
		'#table(columns: 2, table.cell(rowspan: 2)[a], [b], [c], table.cell(rowspan: 2)[d], [e])'
	);
	a.open('a]');
	a.key(' #emph[');
	await wait(10);
	await a.t.removeRow(row(0));
	await wait(10);
	expect(said).toEqual([]);
	a.key('x]');
	await calm(a, b);
	expect(a.now).toContain('[a #emph[x]]');
});

test('copied code stays code', () => {
	const [a] = two('#let n = 2\n#table(columns: 3, str(n) + "x", $x$, 12)');
	a.open('str');
	a.t.select({ x: 0, y: 0 }, { x: 2, y: 0 });
	expect(a.t.copy()).toBe('[#(str(n) + "x")], [$x$], [12],\n');
});
