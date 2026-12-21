// Unit and UI checks for the React renderer.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`FAIL node ${args.join(' ')}`);
    process.exitCode = result.status || 1;
  }
  return result.status === 0;
}

const checks = fs.readdirSync(__dirname)
  .filter((name) => name.startsWith('check-') && name.endsWith('.cjs'))
  .sort();

let failed = 0;
const unitTests = [
  'src/components/touchHoldSpeed.test.mjs',
  ...fs.readdirSync(path.join(root, 'src/components/__tests__')).filter((name) => name.endsWith('.mjs')).map((name) => path.join('src/components/__tests__', name)),
];
if (!run(['--test', ...unitTests])) failed++;
if (!run(['src/components/check-ui-state.cjs'])) failed++;
for (const name of checks) {
  if (!run([path.join('scripts', name)])) failed++;
}
if (failed) {
  console.error(`npm test: ${failed} command(s) failed`);
  process.exitCode = 1;
} else {
  console.log(`npm test: unit tests and ${checks.length + 1} checks passed`);
}
