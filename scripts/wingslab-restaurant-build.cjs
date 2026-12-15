#!/usr/bin/env node
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const remote = process.env.WINGSLAB_DEPLOYMENT_TARGET === 'amplify';
const script = remote ? 'amplify-build.cjs' : 'wingslab-run.cjs';
const args = remote ? ['restaurant'] : ['restaurant', 'build'];
const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
  stdio: 'inherit',
  env: process.env,
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
