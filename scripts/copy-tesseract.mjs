// Copies the tesseract.js worker, WASM core and German language data from npm
// packages into public/tesseract/ so recognition never needs a CDN.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'tesseract');
mkdirSync(out, { recursive: true });

const copy = (from, name) => copyFileSync(from, join(out, name));

copy(join(nm, 'tesseract.js', 'dist', 'worker.min.js'), 'worker.min.js');

// The *.wasm.js variants embed the WASM binary; those are what the worker loads.
const coreDir = join(nm, 'tesseract.js-core');
for (const f of readdirSync(coreDir)) {
  if (/^tesseract-core.*\.wasm\.js$/.test(f)) copy(join(coreDir, f), f);
}

copy(join(nm, '@tesseract.js-data', 'deu', '4.0.0_best_int', 'deu.traineddata.gz'), 'deu.traineddata.gz');
console.log('tesseract assets copied to public/tesseract');
