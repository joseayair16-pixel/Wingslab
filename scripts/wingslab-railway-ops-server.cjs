#!/usr/bin/env node
const http = require('node:http');

if (process.env.WINGSLAB_DEPLOYMENT_TARGET !== 'railway' ||
    process.env.WINGSLAB_PROFILE !== 'railway' ||
    process.env.WINGSLAB_ENVIRONMENT !== 'staging' ||
    process.env.WINGSLAB_OPS_ONLY_CONFIRM !== 'staging') {
  throw new Error('[WingsLab] The temporary operations service is staging-only and requires explicit confirmation.');
}
const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('[WingsLab] Railway must provide a valid PORT.');
}

const server = http.createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end('{"status":"ops-only"}');
    return;
  }
  response.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end('{"error":"not_found"}');
});
server.listen(port, '0.0.0.0');
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
