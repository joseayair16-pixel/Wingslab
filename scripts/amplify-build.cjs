#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assertDeploymentOrigin } = require('../packages/shared/src/wingslab-policy.cjs');

const role = process.argv[2];
if (!['customer', 'restaurant'].includes(role)) {
  throw new Error('[WingsLab] Amplify build requires role "customer" or "restaurant".');
}

const root = path.resolve(__dirname, '..');
const appDir = path.join(root, `packages/web-${role}`);
const nextBin = path.join(root, 'node_modules/next/dist/bin/next');
if (!fs.existsSync(nextBin)) throw new Error('[WingsLab] Install the monorepo dependencies before building.');
if (!['staging', 'production'].includes(process.env.WINGSLAB_ENVIRONMENT)) {
  throw new Error('[WingsLab] Amplify build requires WINGSLAB_ENVIRONMENT=staging or production.');
}
if (process.env.WINGSLAB_EXTERNAL_SERVICES_ENABLED === 'true' &&
    (process.env.WINGSLAB_ENVIRONMENT !== 'staging' ||
     process.env.WINGSLAB_EXTERNAL_SERVICES_CONFIRM !== 'staging')) {
  throw new Error('[WingsLab] Client external features are staging-only and require explicit confirmation.');
}

const env = {
  ...process.env,
  WINGSLAB_CONFIGURED: 'yes',
  WINGSLAB_DEPLOYMENT_TARGET: 'amplify',
  NEXT_PUBLIC_WINGSLAB_ROLE: role,
};
for (const [key, target, socket] of [
  ['NEXT_PUBLIC_API_URL', 'backend', false],
  ['NEXT_PUBLIC_SOCKET_URL', 'backend', true],
  ['NEXT_PUBLIC_CUSTOMER_URL', 'customer', false],
  ['NEXT_PUBLIC_SITE_URL', role, false],
]) {
  env[key] = assertDeploymentOrigin(env[key], target, socket);
}

const result = spawnSync(process.execPath, [nextBin, 'build'], {
  cwd: appDir,
  env,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
