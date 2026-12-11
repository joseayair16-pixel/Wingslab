'use strict';

const assert = require('node:assert/strict');
const net = require('node:net');
const { test } = require('node:test');
const { createLocalRelay } = require('./wingslab-reparto-local.cjs');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

test('relays bytes to the fixed loopback upstream, including upgrade-like traffic', async t => {
  const upstream = net.createServer(socket => socket.pipe(socket));
  t.after(() => upstream.close());
  const upstreamPort = await listen(upstream);
  const relay = createLocalRelay(upstreamPort);
  t.after(() => relay.close());
  const port = await listen(relay);
  const client = net.connect(port, '127.0.0.1');
  t.after(() => client.destroy());
  const payload = 'GET /reparto/ver/token HTTP/1.1\r\nConnection: Upgrade\r\n\r\n';
  const response = await new Promise((resolve, reject) => {
    client.once('error', reject);
    client.once('data', data => resolve(data.toString()));
    client.once('connect', () => client.write(payload));
  });
  assert.equal(response, payload);
  assert.equal(relay.address().address, '127.0.0.1');
});

test('closes the client when the upstream is unavailable', async t => {
  const unused = net.createServer();
  const upstreamPort = await listen(unused);
  await new Promise(resolve => unused.close(resolve));
  const relay = createLocalRelay(upstreamPort);
  t.after(() => relay.close());
  const port = await listen(relay);
  const client = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    client.once('error', reject);
    client.once('close', resolve);
  });
});
