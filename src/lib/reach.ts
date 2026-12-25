// The choices for where a package may be used, in words.
import type { Reach } from './server/reach.ts';

type Choice = { who: Reach['who']; label: string; hint: string };
const PUBLIC: Choice = {
	who: 'public',
	label: 'All documents',
	hint: 'Of everyone who can sign in here'
};
export const reaches = (ofTeam: boolean): Choice[] =>
	ofTeam
		? [
				{ who: 'own', label: "The team's documents", hint: 'Also when they are shared' },
				{
					who: 'members',
					label: "Its members' documents too",
					hint: "The team's, and what its members own"
				},
				PUBLIC
			]
		: [
				{ who: 'own', label: 'My documents', hint: 'Also when I share them' },
				{
					who: 'all-teams',
					label: "My teams' documents",
					hint: 'Every team I am in, now or later'
				},
				{ who: 'teams', label: "Chosen teams' documents", hint: 'And my own' },
				PUBLIC
			];

export const same = (a: Reach, b: Reach) =>
	a.who === b.who && [...a.teams].sort().join() === [...b.teams].sort().join();

/** The button that takes it. */
export function allow(who: Reach['who'], ofTeam: boolean): string {
	const label = reaches(ofTeam).find((r) => r.who === who)!.label;
	return `Allow ${who === 'own' ? 'only ' : ''}${label[0].toLowerCase()}${label.slice(1)}`;
}
