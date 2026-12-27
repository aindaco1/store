#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { updateOpenTax } from '../shared/dust-wave-platform/packages/tax-core/src/open-us-tax-updater.js';
export { updateOpenTax, buildOpenTaxSnapshot, verifyDigest } from '../shared/dust-wave-platform/packages/tax-core/src/open-us-tax-updater.js';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const value = (name) => process.argv.slice(2).find(arg => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  if (!value('--dump') && !value('--manifest')) {
    const builder = new URL('../shared/dust-wave-platform/packages/tax-core/refresh/build.py', import.meta.url);
    execFileSync('python3', ['-B', fileURLToPath(builder), ...process.argv.slice(2)], { stdio: 'inherit' });
  } else if (!value('--dump') || !value('--manifest')) {
    throw new Error('The legacy importer requires both --dump and --manifest');
  } else updateOpenTax({ output: value('--output'), dump: value('--dump'),
    manifest: value('--manifest') ? JSON.parse(await readFile(value('--manifest'), 'utf8')) : undefined
  }).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
