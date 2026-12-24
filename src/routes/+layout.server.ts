import { namespaceOf } from '#lib/server/namespace.ts';
import type { LayoutServerLoad } from './$types';

const base = (url: string | undefined) => url?.replace(/\/+$/, '') || null;

export const load: LayoutServerLoad = ({ locals }) => {
	const auth = base(process.env.AUTHELIA_URL);
	return {
		user: locals.user,
		/** Of their packages: `@markus/…` */
		namespace: namespaceOf(locals.user.name),
		logout: auth && `${auth}/logout`,
		commonplace: base(process.env.COMMONPLACE_URL)
	};
};
