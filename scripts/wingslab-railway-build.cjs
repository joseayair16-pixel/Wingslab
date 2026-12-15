#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const path = require('node:path');

if (process.env.WINGSLAB_DEPLOYMENT_TARGET !== 'railway' ||
    process.env.WINGSLAB_PROFILE !== 'railway' ||
    !['staging', 'production'].includes(process.env.WINGSLAB_ENVIRONMENT)) {
  throw new Error('[WingsLab] Railway build requires the explicit Railway staging/production profile.');
}

const root = path.resolve(__dirname, '..');
function run(args) {
  const result = spawnSync('npm', args, { cwd: root, env: process.env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(['run', 'build', '--workspace', '@sadel/shared']);
const prisma = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'generate', '--schema', 'packages/backend/prisma/schema.prisma'], {
  cwd: root, env: process.env, stdio: 'inherit',
});
if (prisma.error) throw prisma.error;
if (prisma.status !== 0) process.exit(prisma.status ?? 1);
run(['run', 'build', '--workspace', '@sadel/backend']);
