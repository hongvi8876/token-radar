// Token Radar (radar-2): snapshot in, ranked board and dashboard out.
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), scores every pre-token
// protocol with the model in lib/model.ts, writes the ranked board to /output/board.json, the
// dashboard's data to /output/data.js, copies dashboard/ and screenshots/ into /output, and writes
// /output/dossier.json with the vendored make.fun library. Runs twice in grading and writes the
// same bytes both times: no randomness, no clock, no network.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/** The gate's own caps, from the rules: the text cap shapes the dossier, the rest refuse. */
const DOSSIER_TEXT_MAX = 65_536;
const SHOTS = { max: 4, max_bytes: 524_288 };
const DASH = { max_files: 400, max_bytes: 4_194_304 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

/** The value of --name <value>, --name=<value>, or the fallback. */
function flag(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0) {
    if (at + 1 >= args.length) fail(`--${name} needs a value`);
    return args[at + 1]!;
  }
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function main(): void {
  const input = flag('input', '/input');
  const snapshotPath = input.endsWith('.json') ? input : join(input, 'snapshot.json');
  if (!existsSync(snapshotPath)) {
    fail(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input`);
  }
  const out = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const problem = boardIssue(board, snapshot);
  if (problem !== null) fail(`the model wrote a board the gate refuses: ${problem}`);

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(out, 'data.js'), dataScript(radar));

  const copyDir = (from: string, to: string): string[] => {
    if (!existsSync(from)) return [];
    mkdirSync(to, { recursive: true });
    const names: string[] = [];
    for (const name of readdirSync(from)) {
      if (name.startsWith('.')) continue;
      const src = join(from, name);
      if (!statSync(src).isFile()) fail(`${from}/${name} is not a regular file`);
      copyFileSync(src, join(to, name));
      names.push(name);
    }
    return names;
  };

  const dashFiles = copyDir(join(ROOT, 'dashboard'), join(out, 'dashboard'));
  if (!dashFiles.includes('index.html')) fail('dashboard/ holds no index.html');
  if (!dashFiles.some((n) => n.endsWith('.css'))) fail('dashboard/ holds no .css file');
  if (!dashFiles.some((n) => n.endsWith('.js'))) fail('dashboard/ holds no .js file');

  const shots = copyDir(join(ROOT, 'screenshots'), join(out, 'screenshots'));
  if (shots.length < 3) fail(`screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`);
  for (const name of shots) {
    if (!SHOT_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
  }

  // The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, { text_max_bytes: DOSSIER_TEXT_MAX, screenshots: SHOTS, dashboard: DASH }),
  );

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
  );
}

main();
