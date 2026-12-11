'use strict';

// Optional host-only ingress to the existing customer server. No dynamic targets.
const { createRelay } = require('../infrastructure/runtime/edge/relay.cjs');

function createLocalRelay(upstreamPort = 3103) {
  return createRelay('127.0.0.1', upstreamPort);
}

if (require.main === module) {
  const server = createLocalRelay();
  server.on('error', error => {
    console.error(`No se pudo iniciar reparto local en 127.0.0.1:3104: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(3104, '127.0.0.1', () => {
    console.log('Reparto local: http://127.0.0.1:3104/reparto/ (requiere comensal en 3103)');
  });
}

module.exports = { createLocalRelay };
