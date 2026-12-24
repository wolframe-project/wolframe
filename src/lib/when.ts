// Short dates for lists.
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-GB', o);

/** Today the time, in the last week with the day's name, in other years with the year. */
export function when(iso: string, now = new Date()): string {
	const d = new Date(iso);
	const days = Math.round((day(now) - day(d)) / 86_400_000);
	if (days === 0) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
	const date = fmt(d, { day: 'numeric', month: 'short' });
	if (days > 0 && days < 7) return `${fmt(d, { weekday: 'short' })} ${date}`;
	return d.getFullYear() === now.getFullYear() ? date : `${date} ${d.getFullYear()}`;
}
/** Without the year: for days that are near. */
export const shortDay = (iso: string) => fmt(new Date(iso), { day: 'numeric', month: 'short' });
/** When something in the trash is removed for good. */
export function goneOn(deleted: string, now = new Date()): string {
	const d = new Date(deleted);
	d.setDate(d.getDate() + 30);
	return `Gone on ${fmt(d, { day: 'numeric', month: 'short', ...(d < now ? { year: 'numeric' } : {}) })}`;
}
