// A page's SVG, put into the document with as little change as possible: replacing whole pages made
// Firefox freeze for half a second now and then (docs/round-0.md).

/** Links lose their address: clicks go through the compiler, and only safe addresses are opened. */
export function parse(svg: string): Element {
	const page = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
	for (const a of page.querySelectorAll('a'))
		for (const name of a.getAttributeNames()) if (/href$/i.test(name)) a.removeAttribute(name);
	return page;
}

/** Makes `a` equal to `b`, keeping every element that is the same. */
export function patch(a: Element, b: Element) {
	if (a.tagName !== b.tagName || !a.children.length || !b.children.length)
		return void a.replaceWith(b);
	for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
	for (const { namespaceURI, name, value } of [...b.attributes])
		if (a.getAttribute(name) !== value) a.setAttributeNS(namespaceURI, name, value);
	const x = [...a.children],
		y = [...b.children];
	let i = 0,
		j = 0;
	while (i < x.length && i < y.length && x[i].isEqualNode(y[i])) i++;
	while (
		j < x.length - i &&
		j < y.length - i &&
		x[x.length - 1 - j].isEqualNode(y[y.length - 1 - j])
	)
		j++;
	const olds = x.slice(i, x.length - j),
		news = y.slice(i, y.length - j);
	if (olds.length === news.length) olds.forEach((o, k) => patch(o, news[k]));
	else {
		const before = x[x.length - j] ?? null;
		for (const o of olds) o.remove();
		for (const n of news) a.insertBefore(n, before);
	}
}
