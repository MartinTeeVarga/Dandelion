import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { minify } from 'html-minifier-terser';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const assets = join(root, 'assets');
const assetDirectories = ['ffx', 'gfx/w1', 'gfx/w2', 'gfx/w3', 'gfx/wx', 'mfx', 'sfx'];
const maps = (await readdir(assets)).filter(name => /^(SUMMER|AUTUMN|WINTER)-L(?:[0-9]|1[0-9]|20)\.tmx$/.test(name));

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'assets'), { recursive: true });

const html = await readFile(join(root, 'index.html'), 'utf8');
await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: ['web/main.js', 'web/style.css'],
    outdir: 'dist/web',
    external: ['../assets/*'],
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2022',
  }),
  minify(html, { collapseWhitespace: true, removeComments: true })
    .then(output => writeFile(join(dist, 'index.html'), output)),
  ...['manifest.webmanifest', 'ic_launcher-192.png', 'ic_launcher-web.png']
    .map(name => cp(join(root, name), join(dist, name))),
  ...maps.map(name => cp(join(assets, name), join(dist, 'assets', name))),
  ...assetDirectories.map(directory => cp(join(assets, directory), join(dist, 'assets', directory), {
    recursive: true,
    filter: path => !basename(path).startsWith('.'),
  })),
]);

console.log('Built the minified static site in dist/.');
