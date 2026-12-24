import type { LayoutServerLoad } from './$types';

const base = (url: string | undefined) => url?.replace(/\/+$/, '') || null;

export const load: LayoutServerLoad = ({ locals }) => {
	const auth = base(process.env.AUTHELIA_URL);
	return {
		user: locals.user,
		logout: auth && `${auth}/logout`,
		commonplace: base(process.env.COMMONPLACE_URL)
	};
};
