#!/usr/bin/env node
'use strict';

// Local-only WingsLab performance harness. It issues public and authenticated
// GETs, optionally creates one official synthetic login session per role, and
// never creates orders or changes business data. Tokens stay in memory and
// are never emitted in logs or the report.
const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const ROOT = path.resolve(__dirname, '..');
const SERVICES = [
  'wingslab-2b-backend-1',
  'wingslab-2b-customer-1',
  'wingslab-2b-restaurant-1',
  'wingslab-2b-postgres-1',
  'wingslab-2b-redis-1',
  'wingslab-2b-edge-1',
];
const ENDPOINTS = [
  ['menu-api', 'http://127.0.0.1:3101/menu', null],
  ['customer-home', 'http://127.0.0.1:3103/', null],
  ['restaurant-home', 'http://127.0.0.1:3102/', null],
  ['customer-orders', 'http://127.0.0.1:3101/me/pedidos', 'customer'],
  ['customer-profile', 'http://127.0.0.1:3101/customer/profile', 'customer'],
  ['restaurant-orders', 'http://127.0.0.1:3101/restaurant-panel/pedidos', 'restaurant'],
  ['restaurant-report', 'http://127.0.0.1:3101/restaurant-panel/reportes?days=7', 'restaurant'],
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function argumentsOf(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--help' || argv[i] === '-h') args.help = true;
    else if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[++i];
    else throw new Error(`Unexpected argument: ${argv[i]}`);
  }
  return args;
}

function csvInts(value, fallback) {
  const values = (value || fallback).split(',').map((v) => Number(v.trim()));
  if (!values.length || values.some((v) => !Number.isSafeInteger(v) || v < 1 || v > 200)) {
    throw new Error('VU stages must be comma-separated integers from 1 to 200.');
  }
  return values;
}

function unitBytes(value) {
  const match = value.trim().match(/^([\d.]+)\s*(B|kB|KB|MB|GB|KiB|MiB|GiB)$/i);
  if (!match) return 0;
  const unit = match[2].toLowerCase();
  const scale = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, kib: 1024, mib: 1048576, gib: 1073741824 }[unit] || 1;
  return Math.round(Number(match[1]) * scale);
}

function dockerStats() {
  return new Promise((resolve, reject) => {
    execFile('docker', [
      '--context', 'desktop-linux', 'stats', '--no-stream',
      '--format', '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}',
      ...SERVICES,
    ], { encoding: 'utf8', timeout: 10000, maxBuffer: 1024 * 1024 }, (error, output) => {
      if (error) {
        reject(new Error(`Docker resource sample failed: ${error.killed ? 'timeout' : error.message}`));
        return;
      }
      resolve(parseDockerStats(output));
    });
  });
}

function parseDockerStats(output) {
  const result = {};
  for (const line of output.trim().split(/\r?\n/)) {
    const [name, cpuText, memoryText, netText] = line.split('|');
    if (!name) continue;
    const memory = memoryText.split('/')[0].trim().match(/^([\d.]+)\s*(MiB|GiB|MB|GB)$/i);
    const [rx, tx] = netText.split('/').map(unitBytes);
    result[name] = {
      cpuPct: Number(cpuText.replace('%', '')),
      memMiB: memory ? Number((Number(memory[1]) * (/GiB|GB/i.test(memory[2]) ? 1024 : 1)).toFixed(1)) : null,
      rxBytes: rx,
      txBytes: tx,
    };
  }
  return result;
}

function pgStats() {
  const query = `select xact_commit||chr(44)||xact_rollback||chr(44)||blks_read||chr(44)||blks_hit||chr(44)||tup_returned||chr(44)||tup_fetched||chr(44)||(select count(*) from pg_stat_activity where datname=current_database())||chr(44)||(select count(*) from pg_stat_activity where datname=current_database() and state='active') from pg_stat_database where datname=current_database();`;
  const command = `export PGPASSWORD="$(cat /run/secrets/postgres_owner)"; psql -h 127.0.0.1 -U wingslab_owner -d wingslab_local -At -c ${JSON.stringify(query)}`;
  const output = execFileSync('docker', [
    '--context', 'desktop-linux', 'exec', '-u', 'postgres', 'wingslab-2b-postgres-1',
    'sh', '-lc', command,
  ], { encoding: 'utf8' }).trim();
  return output.split(',').map(Number);
}

function redisStats() {
  const command = 'export REDISCLI_AUTH="$(cat /run/secrets/redis_app)"; redis-cli INFO memory; redis-cli INFO stats; redis-cli INFO clients';
  const output = execFileSync('docker', [
    '--context', 'desktop-linux', 'exec', 'wingslab-2b-redis-1', 'sh', '-lc', command,
  ], { encoding: 'utf8' });
  const values = {};
  for (const key of [
    'used_memory', 'used_memory_peak', 'used_memory_rss', 'maxmemory',
    'total_commands_processed', 'instantaneous_ops_per_sec', 'keyspace_hits',
    'keyspace_misses', 'connected_clients',
  ]) {
    const match = output.match(new RegExp(`^${key}:(\\d+)`, 'm'));
    values[key] = match ? Number(match[1]) : null;
  }
  return values;
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)].toFixed(2));
}

function summarizeRows(rows, endpoints) {
  const result = {};
  for (const [name] of endpoints) {
    const selected = rows.filter((row) => row.endpoint === name);
    result[name] = {
      requests: selected.length,
      p50Ms: percentile(selected.map((row) => row.ms), 0.50),
      p95Ms: percentile(selected.map((row) => row.ms), 0.95),
      p99Ms: percentile(selected.map((row) => row.ms), 0.99),
      non2xx: selected.filter((row) => row.status < 200 || row.status >= 300).length,
      decodedBodyBytes: selected.reduce((sum, row) => sum + row.bytes, 0),
    };
  }
  return result;
}

function deltas(before, after) {
  return before.map((value, index) => after[index] - value);
}

function writeReport(reportPath, report) {
  const temporary = `${reportPath}.partial`;
  fs.writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, reportPath);
}

async function httpStage(vus, durationMs, intervalMs, limits, endpoints) {
  let warmupSuccess = 0;
  for (let round = 0; round < 3; round += 1) {
    for (const [, url, role] of endpoints) {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000),
        headers: { 'accept-encoding': 'identity', ...(role ? { authorization: `Bearer ${limits.authTokens?.[role] || ''}` } : {}) },
      });
      if (response.status >= 200 && response.status < 300) warmupSuccess += 1;
      await response.arrayBuffer();
    }
  }
  const start = Date.now();
  const deadline = start + durationMs;
  const before = { docker: await dockerStats(), postgres: pgStats(), redis: redisStats() };
  const rows = [];
  const resourceSamples = [];
  let stopReason = null;
  let highCpuStreak = 0;

  const monitor = (async () => {
    while (Date.now() < deadline && !stopReason) {
      await sleep(5000);
      if (Date.now() >= deadline || stopReason) break;
      const sample = await dockerStats();
      resourceSamples.push(sample);
      let highCpu = false;
      for (const value of Object.values(sample)) {
        if (value.memMiB !== null && value.memMiB >= limits.maxMemMiB) stopReason = `memory>=${limits.maxMemMiB}MiB`;
        if (value.cpuPct >= limits.maxCpuPct) highCpu = true;
      }
      highCpuStreak = highCpu ? highCpuStreak + 1 : 0;
      if (highCpuStreak >= 2) stopReason = `CPU>=${limits.maxCpuPct}% for two samples`;
    }
  })();

  const workers = Array.from({ length: vus }, (_, vu) => (async () => {
    let index = vu;
    while (Date.now() < deadline && !stopReason) {
      const [endpoint, url, role] = endpoints[index++ % endpoints.length];
      const requestStartedAt = Date.now();
      const began = performance.now();
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(10000),
          headers: { 'accept-encoding': 'identity', ...(role ? { authorization: `Bearer ${limits.authTokens?.[role] || ''}` } : {}) },
        });
        const body = Buffer.from(await response.arrayBuffer());
        rows.push({ endpoint, at: requestStartedAt, ms: performance.now() - began, status: response.status, bytes: body.length });
      } catch (error) {
        rows.push({ endpoint, at: requestStartedAt, ms: performance.now() - began, status: 0, bytes: 0, error: error.name });
      }
      const remaining = intervalMs - (performance.now() - began);
      if (remaining > 0) await sleep(remaining);
    }
  })());
  await Promise.all(workers);
  await monitor;

  const after = { docker: await dockerStats(), postgres: pgStats(), redis: redisStats() };
  const elapsedSeconds = (Date.now() - start) / 1000;
  const endpointResults = summarizeRows(rows, endpoints);
  const errors = rows.filter((row) => row.status < 200 || row.status >= 300).length;
  const overallP95 = percentile(rows.map((row) => row.ms), 0.95);
  const windowWidthMs = 15000;
  const windowCount = Math.ceil(elapsedSeconds * 1000 / windowWidthMs);
  const latencyWindows = Array.from({ length: windowCount }, (_, index) => {
    const windowStart = start + index * windowWidthMs;
    const windowRows = rows.filter((row) => row.at >= windowStart && row.at < windowStart + windowWidthMs);
    return {
      fromSeconds: index * windowWidthMs / 1000,
      requests: windowRows.length,
      p50Ms: percentile(windowRows.map((row) => row.ms), 0.50),
      p95Ms: percentile(windowRows.map((row) => row.ms), 0.95),
      p99Ms: percentile(windowRows.map((row) => row.ms), 0.99),
      non2xx: windowRows.filter((row) => row.status < 200 || row.status >= 300).length,
    };
  });
  const cpu = {};
  const memoryMiB = {};
  const networkBytes = {};
  for (const name of SERVICES) {
    const samples = resourceSamples.map((sample) => sample[name]).filter(Boolean);
    const first = before.docker[name];
    const last = after.docker[name];
    if (!first || !last) continue;
    cpu[name] = {
      avgPct: samples.length ? Number((samples.reduce((sum, value) => sum + value.cpuPct, 0) / samples.length).toFixed(2)) : null,
      endPct: last.cpuPct,
      maxSamplePct: Math.max(first.cpuPct, last.cpuPct, ...samples.map((value) => value.cpuPct)),
    };
    memoryMiB[name] = {
      start: first.memMiB,
      end: last.memMiB,
      avg: samples.length ? Number((samples.reduce((sum, value) => sum + value.memMiB, 0) / samples.length).toFixed(1)) : null,
      peakSample: Math.max(first.memMiB || 0, last.memMiB || 0, ...samples.map((value) => value.memMiB || 0)),
    };
    networkBytes[name] = {
      rx: Math.max(0, last.rxBytes - first.rxBytes),
      tx: Math.max(0, last.txBytes - first.txBytes),
    };
  }
  const pgDelta = deltas(before.postgres, after.postgres);
  const pg = {
    xactCommit: pgDelta[0],
    xactRollback: pgDelta[1],
    blocksRead: pgDelta[2],
    blocksHit: pgDelta[3],
    tuplesReturned: pgDelta[4],
    tuplesFetched: pgDelta[5],
    connectionsStart: before.postgres[6],
    connectionsEnd: after.postgres[6],
    activeConnectionsStart: before.postgres[7],
    activeConnectionsEnd: after.postgres[7],
    note: 'Global pg_stat_database deltas; not attributable to individual routes or operations.',
  };
  const maxMemory = Math.max(0, ...Object.values(memoryMiB).map((value) => value.peakSample));
  const thresholdExceeded = errors / Math.max(1, rows.length) > limits.maxErrorRate
    || overallP95 > limits.maxP95Ms
    || maxMemory >= limits.maxMemMiB
    || stopReason;

  return {
    type: 'http',
    vus,
    elapsedSeconds: Number(elapsedSeconds.toFixed(1)),
    requests: rows.length,
    requestsPerSecond: Number((rows.length / elapsedSeconds).toFixed(2)),
    warmupSuccess,
    overall: { p50Ms: percentile(rows.map((row) => row.ms), 0.50), p95Ms: overallP95, p99Ms: percentile(rows.map((row) => row.ms), 0.99), non2xx: errors },
    latencyWindows,
    slowest: [...rows].sort((left, right) => right.ms - left.ms).slice(0, 8).map(({ endpoint, at, ms, status, bytes }) => ({
      endpoint, at: new Date(at).toISOString(), ms: Number(ms.toFixed(2)), status, bytes,
    })),
    endpoints: endpointResults,
    cpu,
    memoryMiB,
    networkBytes,
    postgres: pg,
    redis: { before: before.redis, after: after.redis },
    stopReason: stopReason || (thresholdExceeded ? 'latency/error/resource threshold' : null),
    thresholdExceeded: Boolean(thresholdExceeded),
  };
}

async function socketStage(count, durationMs, token, limits) {
  const { io } = require('socket.io-client');
  const opened = [];
  const outcomes = [];
  const unexpectedDisconnects = [];
  const before = await dockerStats();
  let stageFinished = false;
  let stopReason = null;
  const start = Date.now();
  try {
    for (let i = 0; i < count; i += 1) {
      const handshakeStarted = performance.now();
      const socket = io('http://127.0.0.1:3101', {
        auth: { token },
        path: '/socket.io',
        transports: ['websocket'],
        reconnection: false,
        timeout: 7000,
      });
      const outcome = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), 8000);
        socket.once('connect', () => { clearTimeout(timer); resolve('connected'); });
        socket.once('connect_error', () => { clearTimeout(timer); resolve('rejected'); });
      });
      const handshake = { status: outcome, ms: performance.now() - handshakeStarted };
      outcomes.push(handshake);
      if (outcome === 'connected') {
        opened.push(socket);
        socket.on('disconnect', (reason) => {
          if (!stageFinished && reason !== 'io client disconnect') unexpectedDisconnects.push(reason);
        });
        socket.emit('join-room');
      } else {
        socket.close();
        stopReason = 'socket handshake failure';
        break;
      }
      const current = await dockerStats();
      if (Object.values(current).some((value) => value.memMiB >= limits.maxMemMiB)) {
        stopReason = `memory>=${limits.maxMemMiB}MiB`;
        break;
      }
    }
    const connectedAtPeak = opened.length;
    const monitorStart = await dockerStats();
    const deadline = Date.now() + durationMs;
    const samples = [];
    let minConnectedDuringHold = opened.length;
    while (Date.now() < deadline && !stopReason) {
      await sleep(5000);
      const sample = await dockerStats();
      samples.push(sample);
      minConnectedDuringHold = Math.min(minConnectedDuringHold, opened.filter((socket) => socket.connected).length);
      if (Object.values(sample).some((value) => value.memMiB >= limits.maxMemMiB)) stopReason = `memory>=${limits.maxMemMiB}MiB`;
      if (Object.values(sample).some((value) => value.cpuPct >= limits.maxCpuPct)) stopReason = `CPU>=${limits.maxCpuPct}%`;
    }
    const after = await dockerStats();
    stageFinished = true;
    return {
      type: 'socket',
      requested: count,
      connectedAtPeak,
      rejected: outcomes.filter((value) => value.status !== 'connected').length,
      establishedClientConnections: opened.length,
      minConnectedDuringHold,
      unexpectedDisconnects: unexpectedDisconnects.length,
      handshakeP50Ms: percentile(outcomes.filter((value) => value.status === 'connected').map((value) => value.ms), 0.50),
      handshakeP95Ms: percentile(outcomes.filter((value) => value.status === 'connected').map((value) => value.ms), 0.95),
      durationSeconds: Number(((Date.now() - start) / 1000).toFixed(1)),
      cpuEndPct: Object.fromEntries(SERVICES.map((name) => [name, after[name]?.cpuPct ?? null])),
      memoryMiB: Object.fromEntries(SERVICES.map((name) => [name, {
        start: monitorStart[name]?.memMiB ?? null,
        end: after[name]?.memMiB ?? null,
        peakSample: Math.max(monitorStart[name]?.memMiB || 0, after[name]?.memMiB || 0, ...samples.map((s) => s[name]?.memMiB || 0)),
      }])),
      dockerNetDelta: Object.fromEntries(SERVICES.map((name) => [name, {
        rx: Math.max(0, (after[name]?.rxBytes || 0) - (before[name]?.rxBytes || 0)),
        tx: Math.max(0, (after[name]?.txBytes || 0) - (before[name]?.txBytes || 0)),
      }])),
      stopReason,
    };
  } finally {
    stageFinished = true;
    for (const socket of opened) socket.close();
  }
}

function help() {
  console.log([
    'WingsLab local-only, read-only load harness',
    'Usage: node scripts/wingslab-local-perf.cjs --vus 1,2,5,10 --seconds 90 [options]',
    '  --vus CSV                 Progressive public HTTP VUs (default 1,2,5,10)',
    '  --seconds N               Seconds per HTTP stage (default 90)',
    '  --interval-ms N           Per-VU request interval (default 1000)',
    '  --only CSV                Select public, customer, and restaurant read endpoints',
    '  --auth-seed CSV           Login once via official auth using local synthetic seed: customer,restaurant',
    '  --socket-stages CSV       Optional progressive socket counts',
    '  --socket-token-env NAME   Env var containing a valid local customer/restaurant JWT',
    '  --socket-role ROLE        Use the customer/restaurant token from --auth-seed',
    '  --socket-seconds N        Hold time per socket stage (default --seconds)',
    '  --report PATH             JSON report path under tmp/ (must not already exist)',
    '  --max-p95-ms N            Stop threshold (default 1000)',
    '  --max-error-rate N        Stop threshold (default 0.01)',
    'All HTTP targets are fixed to 127.0.0.1 and only GETs are issued.',
  ].join('\n'));
}

async function loginSyntheticSeeds(roles) {
  if (!roles.length) return {};
  const seed = fs.readFileSync(path.join(ROOT, 'packages/backend/src/scripts/wingslab-seed.ts'), 'utf8');
  const password = seed.match(/const FICTIONAL_PASSWORD = '([^']+)'/)?.[1];
  const customerPhone = seed.match(/const FICTIONAL_PHONE = '([^']+)'/)?.[1];
  const restaurantBlock = seed.slice(seed.indexOf('const restaurantUser'), seed.indexOf('const restaurant ='));
  const restaurantPhone = restaurantBlock.match(/phone: '([^']+)'/)?.[1];
  if (!password || !customerPhone || !restaurantPhone) throw new Error('Synthetic seed login source is unavailable.');
  const credentials = {
    customer: { route: '/auth/login', phone: customerPhone },
    restaurant: { route: '/auth/restaurant-login', phone: restaurantPhone },
  };
  const tokens = {};
  for (const role of roles) {
    const credential = credentials[role];
    if (!credential) throw new Error(`Unsupported synthetic auth role: ${role}`);
    const response = await fetch(`http://127.0.0.1:3101${credential.route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: credential.phone, password }),
      signal: AbortSignal.timeout(10000),
    });
    const body = await response.json();
    if (!response.ok || !body?.data?.token) {
      throw new Error(`Synthetic ${role} login failed (${response.status}, ${body?.error?.code || 'auth error'}).`);
    }
    tokens[role] = body.data.token;
  }
  return tokens;
}

async function main() {
  const args = argumentsOf(process.argv.slice(2));
  if (args.help) return help();
  const stages = csvInts(args.vus, '1,2,5,10');
  const endpointNames = args.only ? args.only.split(',').map((value) => value.trim()) : ENDPOINTS.map(([name]) => name);
  const endpoints = endpointNames.map((name) => {
    const endpoint = ENDPOINTS.find(([candidate]) => candidate === name);
    if (!endpoint) throw new Error(`Unknown endpoint: ${name}`);
    return endpoint;
  });
  const seconds = Number(args.seconds || 90);
  const intervalMs = Number(args['interval-ms'] || 1000);
  const limits = {
    maxP95Ms: Number(args['max-p95-ms'] || 1000),
    maxErrorRate: Number(args['max-error-rate'] || 0.01),
    maxMemMiB: 3072,
    maxCpuPct: 600,
  };
  const authRoles = args['auth-seed'] ? [...new Set(args['auth-seed'].split(',').map((value) => value.trim()))] : [];
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86400 || !Number.isFinite(intervalMs) || intervalMs < 100 || intervalMs > 60000) {
    throw new Error('Invalid duration or request interval.');
  }
  if (ENDPOINTS.some(([, url]) => new URL(url).hostname !== '127.0.0.1')) throw new Error('Non-loopback target refused.');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = path.resolve(ROOT, args.report || `tmp/wingslab-perf-${stamp}.json`);
  const tmpRoot = path.resolve(ROOT, 'tmp');
  if (!reportPath.startsWith(`${tmpRoot}${path.sep}`)) throw new Error('Reports must be written under ignored tmp/.');
  if (fs.existsSync(reportPath)) throw new Error('Refusing to overwrite an existing report.');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });

  limits.authTokens = await loginSyntheticSeeds(authRoles);
  for (const [, , role] of endpoints) {
    if (role && !limits.authTokens[role]) throw new Error(`Endpoint ${role} requires --auth-seed ${role}.`);
  }
  if (args['socket-role'] && !limits.authTokens[args['socket-role']]) {
    throw new Error(`Socket role ${args['socket-role']} requires --auth-seed ${args['socket-role']}.`);
  }

  const report = { startedAt: new Date().toISOString(), mode: 'local production GETs with optional synthetic auth and Socket.IO', endpoints: endpointNames, stages: [], reportPath };
  writeReport(reportPath, report);
  for (const vus of stages) {
    const result = await httpStage(vus, seconds * 1000, intervalMs, limits, endpoints);
    report.stages.push(result);
    report.updatedAt = new Date().toISOString();
    writeReport(reportPath, report);
    console.log(`HTTP_STAGE ${JSON.stringify(result)}`);
    if (result.thresholdExceeded) break;
  }

  const socketStages = args['socket-stages'] ? csvInts(args['socket-stages'], '') : [];
  if (socketStages.length) {
    const tokenEnv = args['socket-token-env'];
    const socketRole = args['socket-role'];
    const token = (socketRole && limits.authTokens[socketRole]) || (tokenEnv && process.env[tokenEnv]);
    if (!token) throw new Error('Socket stages requested but the named token environment variable is unavailable.');
    for (const count of socketStages) {
      const result = await socketStage(count, Number(args['socket-seconds'] || seconds) * 1000, token, limits);
      report.stages.push(result);
      report.updatedAt = new Date().toISOString();
      writeReport(reportPath, report);
      console.log(`SOCKET_STAGE ${JSON.stringify(result)}`);
      if (result.stopReason || result.establishedClientConnections < count) break;
    }
  }
  report.finishedAt = new Date().toISOString();
  writeReport(reportPath, report);
  console.log(`REPORT_PATH=${reportPath}`);
}

main().catch((error) => {
  console.error(`LOAD_HARNESS_FAILED ${error.message}`);
  process.exitCode = 1;
});
