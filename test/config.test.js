import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';

const cleanups = [];
after(async () => {
  for (const clean of cleanups) await clean();
});

async function freePort() {
  const probe = createServer().listen(0);
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

// Vrai serveur sur un DATA_DIR temporaire ; config = contenu initial de config.json (absent = premier lancement).
async function startServer(config) {
  const dir = await mkdtemp(path.join(tmpdir(), 'forge-home-'));
  const file = path.join(dir, 'config.json');
  if (config) await writeFile(file, JSON.stringify(config));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', PORT: port, DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  cleanups.push(async () => {
    child.kill();
    await exited;
    await rm(dir, { recursive: true, force: true });
  });
  await Promise.race([once(child.stdout, 'data'), exited.then(() => assert.fail('le serveur ne démarre pas'))]);

  const call = async (method, url, body) => {
    const res = await fetch(`http://localhost:${port}${url}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    return res.json();
  };
  return { call, saved: async () => JSON.parse(await readFile(file, 'utf8')) };
}

const APPS = [
  { name: 'Un', url: 'http://127.0.0.1:1/', category: 'Médias', featured: true },
  { name: 'Deux', url: 'http://127.0.0.1:2/', category: '' },
];
const stored = (extra) => ({ version: 1, title: 'Test', apps: APPS, favicon: null, auth: { mode: 'none' }, secret: 's', ...extra });

test('une ancienne config (cards, sans accent) est lue en panels et indigo', async () => {
  const { call } = await startServer(stored({ layout: 'cards' }));
  const cfg = await call('GET', '/api/config');
  assert.equal(cfg.layout, 'panels');
  assert.equal(cfg.accent, 'indigo');
});

test('une valeur inconnue est lue comme la valeur par défaut, une valeur connue est gardée', async () => {
  const unknown = await (await startServer(stored({ layout: 'zigzag', accent: 'mauve' }))).call('GET', '/api/config');
  assert.deepEqual([unknown.layout, unknown.accent], ['panels', 'indigo']);
  const known = await (await startServer(stored({ layout: 'minimal', accent: 'rose' }))).call('GET', '/api/config');
  assert.deepEqual([known.layout, known.accent], ['minimal', 'rose']);
});

test('setup accepte accent et featured, absent si faux', async () => {
  const { call, saved } = await startServer();
  const apps = [APPS[0], { ...APPS[1], featured: false }];
  const cfg = await call('POST', '/api/setup', { title: 'Test', accent: 'green', apps, auth: { mode: 'none' } });
  assert.equal(cfg.layout, 'panels');
  assert.equal(cfg.accent, 'green');
  assert.deepEqual(cfg.apps, APPS);
  assert.deepEqual((await saved()).apps, APPS);
});

test('PUT change accent, le garde s’il est omis et remplace une valeur inconnue par indigo', async () => {
  const { call, saved } = await startServer(stored({ layout: 'panels', accent: 'rose' }));
  const body = { title: 'Test', layout: 'panels', apps: APPS };
  assert.equal((await call('PUT', '/api/config', body)).accent, 'rose');
  assert.equal((await saved()).accent, 'rose');
  assert.equal((await call('PUT', '/api/config', { ...body, accent: 'blue' })).accent, 'blue');
  assert.equal((await call('PUT', '/api/config', { ...body, accent: 'mauve' })).accent, 'indigo');
});
