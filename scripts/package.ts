/**
 * npm run package
 *
 * Makes out/OpenDive: a folder that runs on a Windows PC without Node. It holds
 * Electron's own files under our name, and beside them our compiled code with
 * the one package it needs.
 */

import { cpSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { brand } from './brand.ts';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  console.error('The hands of OpenDive only know Windows so far, so it can only be packaged there (x64).');
  process.exit(1);
}
const root = path.join(import.meta.dirname, '..');
// Without what earlier builds have left there.
rmSync(path.join(root, 'dist'), { recursive: true, force: true });
await import('./build.ts');

const out = path.join(root, 'out', 'OpenDive');
const app = path.join(out, 'resources', 'app');
const program = path.join(out, 'OpenDive.exe');
const { devDependencies: _, scripts: __, private: ___, ...about } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const require = createRequire(import.meta.url);
// The package answers with the path of its program, and downloads it first when it is not there yet.
const electron = require('electron') as string;

rmSync(out, { recursive: true, force: true });
cpSync(path.dirname(electron), out, {
  recursive: true,
  filter: (file) => path.basename(file) !== 'default_app.asar', // What Electron shows when it has no app.
});
renameSync(path.join(out, 'electron.exe'), program);

for (const part of ['dist', 'LICENSE']) cpSync(path.join(root, part), path.join(app, part), { recursive: true });
for (const name of ['koffi', '@koromix/koffi-win32-x64']) {
  cpSync(path.dirname(require.resolve(name)), path.join(app, 'node_modules', name), { recursive: true });
}
writeFileSync(path.join(app, 'package.json'), `${JSON.stringify(about, null, 2)}\n`);

brand(program, { icon: path.join(root, 'src/ui/icons/app.ico'), name: about.productName, version: about.version, copyright: 'MIT License' });
console.log(`Made ${path.relative(process.cwd(), out)}. Start OpenDive.exe in it.`);
