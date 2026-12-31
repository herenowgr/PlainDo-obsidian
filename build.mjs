import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { palette } from './src/highlighting.mjs';

// The folder for the built plugin. The Obsidian repository builds into its root.
const out = process.argv[2] ?? 'dist';
const pluginLicense = await readFile('LICENSE', 'utf8');
const coreLicense = await readFile('node_modules/@plaindo/gtdtxt-core/LICENSE', 'utf8');
const notices = `GTD-txt (PlainDo Obsidian plug-in):\n\n${pluginLicense.trim()}\n\nIncludes @plaindo/gtdtxt-core:\n\n${coreLicense.trim()}`;

await build({
  entryPoints: ['src/main.js'],
  outfile: join(out, 'main.js'),
  bundle: true,
  target: 'es2021',
  format: 'cjs',
  external: ['obsidian', '@codemirror/*'],
  legalComments: 'inline',
  // Obsidian installs only main.js, manifest.json and styles.css, so both licenses travel inside main.js.
  banner: { js: `/*\n${notices.replaceAll('\r\n', '\n')}\n*/` },
  logLevel: 'info',
});

const colors = ['light', 'dark'].map((theme) =>
  `.theme-${theme} {\n${Object.entries(palette).map(([role, shades]) =>
    `  --gtdtxt-${role}: ${shades[theme]};`).join('\n')}\n}`).join('\n\n');
const styles = await readFile('src/styles.css', 'utf8');
await writeFile(join(out, 'styles.css'), (colors + '\n\n' + styles).replaceAll('\r\n', '\n'));

if (out !== '.') {
  await copyFile('manifest.json', join(out, 'manifest.json'));
  await writeFile(join(out, 'CORE-LICENSE.txt'), coreLicense);
}
