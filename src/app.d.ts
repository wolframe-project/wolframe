import type { User } from '#lib/server/access.ts';

declare global {
	/** Which Wolframe this is, see `vite.config.ts`. */
	const __BUILD__: string;
	namespace App {
		interface Locals {
			user: User;
		}
	}
}

export {};
