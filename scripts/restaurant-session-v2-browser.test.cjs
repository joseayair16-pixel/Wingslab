// Local, isolated Chrome integration test. No app server or real credentials.
// Run: node scripts/restaurant-session-v2-browser.test.cjs
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const ts = require('typescript');

const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const source = fs.readFileSync(path.join(__dirname, '../packages/shared/src/restaurant-session-v2-store.ts'), 'utf8');
const moduleCode = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ES2020 } }).outputText;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wingslab-session-browser-'));
let chrome, server;

async function main() {
  server = http.createServer((req, res) => {
    if (req.url === '/store.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end(moduleCode);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<script type="module">
        import { createRestaurantSessionV2Store } from '/store.js';
        window.store = createRestaurantSessionV2Store({storage: localStorage, locks: navigator.locks, crypto});
        window.ready = true;
      </script>`);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  chrome = spawn(chromePath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-extensions', '--disable-sync', '--metrics-recording-only',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise((_, reject) => {
    chrome.once('error', reject);
    chrome.once('exit', code => reject(new Error(`Chrome exited early (${code})`)));
  });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const port = await Promise.race([exited, (async () => {
    for (let i = 0; i < 100; i++) {
      if (fs.existsSync(portFile)) return Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('Chrome did not expose DevTools');
  })()]);
  async function tab() {
    const info = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(origin)}`, { method: 'PUT' }).then(r => r.json());
    const ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (!msg.id || !pending.has(msg.id)) return;
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    };
    async function evaluate(expression) {
      const id = ++seq;
      const result = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
      });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    for (let i = 0; i < 100; i++) {
      if (await evaluate('window.ready === true')) return { evaluate, ws };
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('Page did not load');
  }
  const a = await tab(), b = await tab();
  const run = (tab, code) => tab.evaluate(`(async () => { ${code} })()`);
  const loginReply = name => `{status:200,body:{success:true,data:{token:'token-${name}',refreshToken:'refresh-${name}',user:{name:'${name}'}}}}`;
  const refreshReply = `{status:200,body:{success:true,data:{token:'token-rotated',refreshToken:'refresh-rotated'}}}`;
  assert.equal(await run(a, 'return !!navigator.locks && isSecureContext'), true);
  assert.equal(await run(b, 'return !!navigator.locks && isSecureContext'), true);
  await run(a, `window.first = await store.login(async () => (${loginReply('first')}));`);
  assert.equal(await run(b, 'return store.read().token'), 'token-first');

  // Holding the real lock in one tab blocks a store write in the other tab.
  await run(a, `window.lockHeld = new Promise(resolve => { window.lockStarted = resolve; });
    window.lockTask = navigator.locks.request('wingslab.restaurant.session.v2.lock', async () => {
      window.lockStarted(); await new Promise(resolve => { window.releaseLock = resolve; });
    }); await window.lockHeld;`);
  await run(b, `window.lockWriteDone = false; window.lockWrite = store.cancelLogin().then(() => { window.lockWriteDone = true; });`);
  await run(a, `await new Promise(resolve => setTimeout(resolve, 100));`);
  assert.equal(await run(b, 'return window.lockWriteDone'), false);
  await run(a, 'window.releaseLock(); await window.lockTask;');
  await run(b, 'await window.lockWrite;');
  console.log('PASS: same-origin storage and real cross-tab Web Lock exclusion');

  // Both calls must enter their network callbacks before either gets a reply.
  const startRefresh = tab => run(tab, `window.entered = new Promise(resolve => { window.signalEntered = resolve; });
    window.refreshTask = store.refreshResult(store.read().generation, async input => {
      window.refreshInput = input; window.signalEntered();
      return await new Promise(resolve => { window.finishRefresh = resolve; });
    }); await window.entered;`);
  await Promise.all([startRefresh(a), startRefresh(b)]);
  assert.equal(await run(a, 'return window.refreshInput.operation'), await run(b, 'return window.refreshInput.operation'));
  assert.equal(await run(a, 'return window.refreshInput.refreshToken'), await run(b, 'return window.refreshInput.refreshToken'));
  await run(a, `window.finishRefresh(${refreshReply});`);
  assert.equal(await run(a, 'return (await window.refreshTask).status'), 'refreshed');
  await run(b, `window.finishRefresh(${refreshReply});`);
  assert.equal(await run(b, 'return (await window.refreshTask).status'), 'stale');
  assert.equal(await run(b, 'return store.read().refresh'), 'refresh-rotated');
  console.log('PASS: parallel refresh shares operation and only one response commits');

  // Simulate a server-side rotation whose response never reaches the caller.
  await run(a, `window.lostInput = null;
    try { await store.refreshResult(store.read().generation, async input => { window.lostInput = input; throw new Error('lost response'); }); }
    catch (e) { if (e.message !== 'lost response') throw e; }`);
  assert.equal(await run(b, 'return store.read().pending.operationId'), await run(a, 'return window.lostInput.operation'));
  await run(b, `window.retryInput = null; window.retryResult = await store.refreshResult(store.read().generation, async input => {
    window.retryInput = input; return ${refreshReply};
  });`);
  assert.equal(await run(b, 'return window.retryInput.operation'), await run(a, 'return window.lostInput.operation'));
  assert.equal(await run(b, 'return window.retryInput.refreshToken'), await run(a, 'return window.lostInput.refreshToken'));
  assert.equal(await run(b, 'return window.retryResult.status'), 'refreshed');
  assert.equal(await run(a, 'return store.read().pending'), null);
  console.log('PASS: lost response preserves pending operation for retry in other tab');

  // An old logout response must not erase a new login.
  await run(a, `window.logoutEntered = new Promise(resolve => { window.signalLogout = resolve; });
    window.logoutTask = store.logout(store.read().generation, async () => {
      window.signalLogout(); return await new Promise(resolve => { window.finishLogout = resolve; });
    }); await window.logoutEntered;`);
  await run(b, `window.newSession = await store.login(async () => (${loginReply('new')}));`);
  await run(a, `window.finishLogout({status:200,body:{success:true}}); await window.logoutTask;`);
  assert.equal(await run(a, 'return store.read().token'), 'token-new');
  assert.equal(await run(a, 'return store.read().generation'), await run(b, 'return window.newSession.generation'));

  // A later logout also invalidates an earlier login still in flight.
  await run(a, `window.loginEntered = new Promise(resolve => { window.signalLogin = resolve; });
    window.loginTask = store.login(async () => { window.signalLogin(); return await new Promise(resolve => { window.finishLogin = resolve; }); });
    await window.loginEntered;`);
  await run(b, `await store.logout(store.read().generation, async () => ({status:200,body:{success:true}}));`);
  await run(a, `window.finishLogin(${loginReply('late')});`);
  assert.equal(await run(a, 'return await window.loginTask'), null);
  assert.equal(await run(b, 'return store.read()'), null);
  console.log('PASS: logout/login races preserve newer session and cancel older login');
  a.ws.close(); b.ws.close();
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (chrome && chrome.exitCode === null) {
    chrome.kill();
    await new Promise(resolve => { chrome.once('exit', resolve); setTimeout(resolve, 2000); });
  }
  if (server) await new Promise(resolve => server.close(resolve));
  fs.rmSync(profile, { recursive: true, force: true });
});
