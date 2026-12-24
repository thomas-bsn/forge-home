import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server/index.js', import.meta.url));
const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(condition, message) {
  for (const end = Date.now() + 5000; Date.now() < end; await sleep(20)) if (await condition()) return;
  assert.fail(message);
}

// Fausse app : compte les requêtes reçues, répond avec le code `status`.
async function fakeApp(status = 200) {
  const app = { hits: 0, status, delay: 0 };
  const server = createServer(async (req, res) => {
    app.hits++;
    await sleep(app.delay);
    res.writeHead(app.status).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => (server.closeAllConnections(), new Promise((r) => server.close(r))));
  app.url = `http://127.0.0.1:${server.address().port}`;
  return app;
}

async function freePort() {
  const server = createServer();
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}

// `preload` : code exécuté avant le serveur, pour accélérer ses horloges sans option dédiée en production.
async function startServer({ config, preload = '' } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'forge-home-'));
  const configFile = path.join(dir, 'config.json');
  const writeConfig = (cfg) => writeFile(configFile, typeof cfg === 'string' ? cfg : JSON.stringify(cfg));
  if (config) await writeConfig(config);
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, SERVER], {
    env: { ...process.env, NODE_ENV: 'test', PORT: port, DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const server = { child, configFile, writeConfig, logs: '' };
  child.stdout.on('data', (d) => (server.logs += d));
  child.stderr.on('data', (d) => (server.logs += d));
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    await rm(dir, { recursive: true, force: true });
  });
  server.request = (url, init) => fetch(`http://127.0.0.1:${port}${url}`, init);
  server.post = (url, body, headers) =>
    server.request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  server.apps = async (headers) => (await server.request('/api/apps', { headers })).json();
  await until(() => server.logs.includes('API prête'), 'le serveur ne démarre pas');
  return server;
}

const configWith = (...apps) => ({ version: 1, title: 'Test', layout: 'cards', favicon: null, auth: { mode: 'none' }, secret: 'x', apps });
const entry = (app, extra) => ({ name: 'App', url: app.url, category: '', ...extra });

test('une lecture publique n’efface pas le suivi des apps secrètes', async () => {
  const open = await fakeApp();
  const hidden = await fakeApp(500);
  const server = await startServer();
  const setup = await server.post('/api/setup', {
    title: 'Test',
    apps: [entry(open), entry(hidden, { name: 'Secrète', secret: true })],
    auth: { mode: 'password', password: 'mot-de-passe' },
  });
  assert.equal(setup.status, 200);
  const admin = { cookie: setup.headers.get('set-cookie').split(';')[0] };

  const before = (await server.apps(admin))[1];
  assert.equal(before.status, 'down');
  await sleep(20);
  const visible = await server.apps();
  assert.deepEqual(visible.map((a) => a.url), [open.url]);
  await server.post('/api/apps/refresh');
  const later = (await server.apps(admin))[1];
  assert.equal(later.downSince, before.downSince);
  assert.ok(later.history.length > before.history.length);
});

test('/api/apps renvoie le dernier résultat connu, au même format, sans relancer de requête par client', async () => {
  const app = await fakeApp();
  const server = await startServer({ config: configWith(entry(app, { checkUrl: `${app.url}/sante` })) });
  const [first] = await server.apps();
  const hits = app.hits;
  await Promise.all(Array.from({ length: 10 }, () => server.apps()));
  assert.equal(app.hits, hits);

  const { responseTime, checkedAt } = first;
  assert.equal(typeof responseTime, 'number');
  assert.equal(typeof checkedAt, 'number');
  assert.deepEqual(first, {
    name: 'App',
    url: app.url,
    category: '',
    favicon: `/api/favicon?url=${encodeURIComponent(app.url)}`,
    status: 'up',
    code: 200,
    responseTime,
    history: [{ status: 'up', responseTime }],
    downSince: null,
    checkedAt,
  });
});

test('checkedAt est l’heure de la vérification, pas celle de la lecture', async () => {
  const app = await fakeApp();
  const start = Date.now();
  const server = await startServer({ config: configWith(entry(app)) });
  const [first] = await server.apps();
  const read = Date.now();
  assert.ok(first.checkedAt >= start && first.checkedAt <= read);
  await sleep(50);
  assert.equal((await server.apps())[0].checkedAt, first.checkedAt);
  const [refreshed] = await (await server.post('/api/apps/refresh')).json();
  assert.ok(refreshed.checkedAt > read);
});

test('une app ajoutée, ou dont l’URL de vérification change, est vérifiée tout de suite', async () => {
  const [app, added, inner] = [await fakeApp(), await fakeApp(500), await fakeApp(503)];
  const server = await startServer({ config: configWith(entry(app)) });
  await server.apps();

  await server.writeConfig(configWith(entry(app), entry(added)));
  assert.deepEqual((await server.apps()).map((a) => a.code), [200, 500]);

  await server.writeConfig(configWith(entry(app, { checkUrl: inner.url }), entry(added)));
  assert.deepEqual((await server.apps()).map((a) => a.code), [503, 500]);
});

test('Rafraîchir force une passe, une seule pour tous les clients', async () => {
  const app = await fakeApp();
  const server = await startServer({ config: configWith(entry(app)) });
  await server.apps();
  const hits = app.hits;
  app.status = 500;
  app.delay = 100;
  const answers = await Promise.all(Array.from({ length: 10 }, () => server.post('/api/apps/refresh')));
  for (const res of answers) assert.equal((await res.json())[0].status, 'down');
  await server.post('/api/apps/refresh');
  assert.equal(app.hits, hits + 1);
});

test('Rafraîchir refait une passe une fois les 5 s écoulées', async () => {
  // Horloge du serveur 20 fois plus rapide : 5 s y durent 250 ms.
  const preload = 'const now = performance.now.bind(performance); performance.now = () => now() * 20;';
  const app = await fakeApp();
  const server = await startServer({ config: configWith(entry(app)), preload });
  await server.apps();
  await server.post('/api/apps/refresh');
  const hits = app.hits;
  await sleep(300);
  await server.post('/api/apps/refresh');
  assert.equal(app.hits, hits + 1);
});

// Le minuteur de 30 s du serveur bat toutes les 100 ms.
const FAST_TIMER = 'const set = setInterval; globalThis.setInterval = (fn, ms) => set(fn, ms / 300);';

test('les apps sont vérifiées toutes les 30 s sans aucun visiteur', async () => {
  const app = await fakeApp();
  await startServer({ config: configWith(entry(app, { secret: true })), preload: FAST_TIMER });
  await until(() => app.hits >= 3, 'pas de vérification périodique');
});

test('une app lente ne fait pas se chevaucher les passes', async () => {
  const slow = await fakeApp();
  const fast = await fakeApp();
  slow.delay = 700;
  await startServer({ config: configWith(entry(slow), entry(fast)), preload: FAST_TIMER });
  await until(() => fast.hits === 1, 'pas de première passe');
  await sleep(400);
  assert.equal(fast.hits, 1);
});

test('une config absente ou illisible ne fait pas tomber le serveur, qui reprend ensuite', async () => {
  const app = await fakeApp();
  const server = await startServer({ preload: FAST_TIMER });
  assert.deepEqual(await server.apps(), []);
  for (const broken of ['{ pas du json', '{}', '{"apps": 3}', '{"apps": [null]}']) {
    await server.writeConfig(broken);
    await sleep(150);
    await server.apps().catch(() => {});
    assert.equal(server.child.exitCode, null, server.logs);
  }
  await server.writeConfig(configWith(entry(app)));
  await until(() => app.hits >= 2, 'les vérifications ne reprennent pas');
  assert.equal((await server.apps())[0].status, 'up');
});
