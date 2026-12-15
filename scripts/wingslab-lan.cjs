'use strict';

// Explicit, temporary LAN access to the four existing loopback services only.
// Never forwards PostgreSQL, Redis or arbitrary hosts.
const http = require('node:http');
const os = require('node:os');

const address = process.argv[2];
const localAddresses = Object.values(os.networkInterfaces()).flat().filter(Boolean)
  .filter(item => item.family === 'IPv4' && !item.internal).map(item => item.address);
if (!address || !localAddresses.includes(address) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)) {
  console.error('Uso: node scripts/wingslab-lan.cjs <IPv4 privada de esta Mac>');
  process.exit(1);
}

const ports = [3101, 3102, 3103, 3104];
const validOrigins = new Set(ports.map(port => `http://${address}:${port}`));
const servers = [];

function prepare(req, port) {
  const origin = req.headers.origin;
  if (origin && !validOrigins.has(origin)) return null;
  const headers = { ...req.headers, host: `127.0.0.1:${port}` };
  if (origin) headers.origin = origin.replace(`http://${address}:`, 'http://127.0.0.1:');
  return { host: '127.0.0.1', port, method: req.method, path: req.url, headers };
}

function responseHeaders(headers, req, port) {
  const result = { ...headers };
  if (req.headers.origin && result['access-control-allow-origin']) {
    result['access-control-allow-origin'] = req.headers.origin;
    result.vary = result.vary ? `${result.vary}, Origin` : 'Origin';
  }
  if (result.location) {
    result.location = result.location.replace(/http:\/\/(?:127\.0\.0\.1|localhost):(310[1-4])/g, `http://${address}:$1`);
  }
  if (port !== 3101 && String(result['content-type'] || '').includes('text/html')) {
    result['set-cookie'] = [...(result['set-cookie'] || []), 'wingslab_lan=1; Path=/; SameSite=Lax'];
  }
  return result;
}

for (const port of ports) {
  const server = http.createServer((req, res) => {
    const options = prepare(req, port);
    if (!options) { res.writeHead(403).end(); return; }
    const upstream = http.request(options, response => {
      res.writeHead(response.statusCode || 502, responseHeaders(response.headers, req, port));
      response.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  server.on('connection', socket => {
    socket.on('error', () => socket.destroy());
  });
  server.on('upgrade', (req, socket, head) => {
    const options = prepare(req, port);
    if (!options) { socket.destroy(); return; }
    const upstream = http.request(options);
    upstream.on('upgrade', (response, connection, upstreamHead) => {
      connection.on('error', () => { connection.destroy(); socket.destroy(); });
      const headers = responseHeaders(response.headers, req, port);
      socket.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n` +
        Object.entries(headers).flatMap(([key, value]) =>
          (Array.isArray(value) ? value : [value]).map(item => `${key}: ${item}`)).join('\r\n') + '\r\n\r\n');
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) connection.write(head);
      connection.pipe(socket).pipe(connection);
    });
    upstream.on('response', () => socket.destroy());
    upstream.on('error', () => socket.destroy());
    upstream.end();
  });
  server.on('error', error => { console.error(`No se pudo abrir ${address}:${port}: ${error.message}`); process.exit(1); });
  server.listen(port, address);
  servers.push(server);
}
console.log(`WingsLab LAN activo en ${address}:3102, 3103 y 3104; API en 3101.`);
process.on('SIGTERM', () => servers.forEach(server => server.close()));
