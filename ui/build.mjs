import { build } from 'esbuild';
import { compile, compileModule } from 'svelte/compiler';
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ui = path.dirname(fileURLToPath(import.meta.url));
const fingerprint = (content) => createHash('sha256').update(String(content).replaceAll('\r\n', '\n')).digest('hex');
process.chdir(ui);
await mkdir('.generated', { recursive: true });
const tailwind = spawnSync(process.execPath, ['node_modules/@tailwindcss/cli/dist/index.mjs', '-i', 'src/timeline.css', '-o', '.generated/timeline.css', '--minify'], { stdio: 'inherit' });
if (tailwind.status !== 0) process.exit(tailwind.status ?? 1);
const outputRoot = path.resolve(ui, '../web/views/compiled');
if (path.relative(path.resolve(ui, '..'), outputRoot) !== path.join('web', 'views', 'compiled')) throw new Error('Invalid generated output scope');
await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });
const warnings = new Set();
const result = await build({
  entryPoints: { 'view-data': 'src/data.js', diagram: 'src/diagram.svelte.js', gantt: 'src/gantt.svelte.js', infographic: 'src/infographic.svelte.js', graph: 'src/graph.svelte.js', 'relation-map': 'src/relation-map.svelte.js', dossier: 'src/dossier.svelte.js', flow: 'src/flow.svelte.js', timeline: 'src/timeline.svelte.js', kanban: 'src/kanban.svelte.js', map: 'src/map.js', 'map-worker':'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs' },
  bundle: true, minify: true, splitting: true, format: 'esm', platform: 'browser', target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' }, conditions: ['svelte', 'browser', 'production'],
  outdir: outputRoot, chunkNames: 'shared-[hash]', loader: { '.css': 'text' }, metafile: true,
  legalComments: 'linked',
  plugins: [{ name: 'svelte', setup(builder) {
    builder.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => {
      const output = compile(await readFile(filename, 'utf8'), { filename, generate: 'client', css: 'injected', dev: false });
      if (filename.startsWith(path.join(ui, 'src'))) for (const warning of output.warnings) warnings.add(`${path.basename(filename)}: ${warning.code}: ${warning.message}`);
      return { contents: output.js.code, loader: 'js', resolveDir: path.dirname(filename) };
    });
    builder.onLoad({ filter: /\.svelte\.js$/ }, async ({ path: filename }) => ({
      contents: compileModule(await readFile(filename, 'utf8'), { filename, generate: 'client', dev: false }).js.code,
      loader: 'js', resolveDir: path.dirname(filename),
    }));
  } }],
});
if (warnings.size) { for (const warning of warnings) console.error(warning); throw new Error('Resolve component warnings before bundling'); }
const packages = new Map();
const usedInputs = new Set(['node_modules/tailwindcss/package.json']);
for (const output of Object.values(result.metafile.outputs)) for (const [input, info] of Object.entries(output.inputs)) {
  if (info.bytesInOutput && input.includes('node_modules/')) usedInputs.add(input);
}
for (const input of usedInputs) {
  const segments = input.split('node_modules/').at(-1).split('/');
  const name = segments[0].startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
  if (packages.has(name)) continue;
  const directory = path.join(ui, 'node_modules', name);
  const metadata = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
  const licenses = (await readdir(directory)).filter((name) => /^(licen[sc]e|copying|notice)(\.|$)/i.test(name));
  if (!licenses.length) throw new Error(`No license text for bundled package ${name}`);
  packages.set(name, { version: metadata.version, license: metadata.license,
    text: (await Promise.all(licenses.map(async (file) => `${file}\n${await readFile(path.join(directory, file), 'utf8')}`))).join('\n') });
}
const sorted = [...packages.entries()].sort(([a], [b]) => a.localeCompare(b));
await writeFile(path.join(outputRoot, 'THIRD-PARTY-NOTICES.txt'), sorted.map(([name, pkg]) => `${'='.repeat(72)}\n${name} ${pkg.version} (${pkg.license})\n${pkg.text}`).join('\n\n'));
const files = {};
for (const name of (await readdir(outputRoot)).sort()) files[name] = fingerprint(await readFile(path.join(outputRoot, name), 'utf8'));
const sources = {};
async function sourceFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await sourceFiles(filename);
    else sources[path.relative(ui, filename).replaceAll('\\', '/')] = fingerprint(await readFile(filename, 'utf8'));
  }
}
await sourceFiles(path.join(ui, 'src'));
for (const name of ['build.mjs', 'package.json', 'package-lock.json']) sources[name] = fingerprint(await readFile(path.join(ui, name), 'utf8'));
for (const name of ['../web/client.js', '../web/theme.js', '../web/themes/palettes.js', '../web/themes/series.js']) {
  sources[name] = fingerprint(await readFile(path.join(ui, name), 'utf8'));
}
await writeFile(path.join(outputRoot, 'build.json'), JSON.stringify({
  hashFormat: 'utf8-lf-sha256', packages: Object.fromEntries(sorted.map(([name, { version, license }]) => [name, { version, license }])), files, sources,
}, null, 2) + '\n');
console.log(`Built component views (${packages.size} bundled packages; licenses retained).`);
