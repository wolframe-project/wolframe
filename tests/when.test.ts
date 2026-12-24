import { expect, test } from 'bun:test';
import { goneOn, when } from '../src/lib/when.ts';

const now = new Date(2026, 11, 24, 15, 0);
const at = (...d: [number, number, number, number?, number?]) => new Date(...d).toISOString();

test('when something was edited', () => {
	expect(when(at(2026, 11, 24, 9, 5), now)).toBe('09:05');
	expect(when(at(2026, 11, 23, 23, 59), now)).toBe('Wed 23 Dec');
	expect(when(at(2026, 11, 18, 8), now)).toBe('Fri 18 Dec');
	expect(when(at(2026, 11, 9), now)).toBe('9 Dec');
	expect(when(at(2025, 11, 23), now)).toBe('23 Dec 2025');
});
test('the trash is emptied after 30 days', () => {
	expect(goneOn(at(2026, 11, 12, 12), now)).toBe('Gone on 11 Jan');
});
