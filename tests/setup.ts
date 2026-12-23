// Import this first: the server's modules open the database in DATA_DIR when they are loaded.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'wolframe-test-'));
