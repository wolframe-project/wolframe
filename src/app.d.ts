import type { User } from '#lib/server/access.ts';

declare global {
	namespace App {
		interface Locals {
			user: User;
		}
	}
}

export {};
