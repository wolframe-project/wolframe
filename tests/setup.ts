// Import this first: the server's modules open the database in DATA_DIR when they are loaded.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const scratch = () => mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'wolframe-test-'));

process.env.DATA_DIR = scratch();
