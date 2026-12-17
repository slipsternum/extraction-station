// Single entry for the e2e suite: `node tests/e2e/run.mjs`. Each test file starts its own server via `uv run kiosk`
// on a throwaway data dir. Exits non-zero on any failure. Screenshots go to docs/screenshots/.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(here).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => join(here, f));
const only = process.argv.slice(2);
const run = only.length ? files.filter((f) => only.some((o) => f.includes(o))) : files;
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', ...run], { stdio: 'inherit', cwd: join(here, '..', '..') });
process.exit(r.status == null ? 1 : r.status);
