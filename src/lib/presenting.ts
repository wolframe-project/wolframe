// The way from the document to its presentation.
import { toast } from 'svelte-sonner';

/** The presenter's window, from a click. One for each document: if it is open already, it comes to the
 *  front and its talk goes on. `page`: where to begin, from 0. */
export function present(id: string, page = 0) {
	const [w, h] = [Math.min(1440, screen.availWidth), Math.min(900, screen.availHeight)];
	const place = `popup,left=${(screen.availWidth - w) / 2},top=${(screen.availHeight - h) / 2}`;
	const win = window.open('', `wolframe-present-${id}`, `${place},width=${w},height=${h}`);
	if (!win) return void toast('The browser has blocked the window. Allow it for this site.');
	let at = '';
	try {
		at = win.location.pathname;
	} catch {
		// it has gone somewhere else
	}
	const url = `/d/${id}/present`;
	if (at !== url) win.location.href = url + (page ? `#${page + 1}` : '');
	win.focus();
}
