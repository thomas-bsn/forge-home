import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const SERVER = path.resolve(import.meta.dirname, '../server/index.js');
const now = () => Math.floor(Date.now() / 1000);

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function startServer(root, { mode, updates = path.join(root, 'updates') }) {
  const port = await freePort();
  const env = { ...process.env, NODE_ENV: 'test', PORT: port, DATA_DIR: path.join(root, `data-${mode}-${port}`), UPDATE_CHECK: 'false', UPDATES_SELF: 'home' };
  delete env.UPDATES_DIR;
  if (updates) env.UPDATES_DIR = updates;
  const child = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', () => reject(new Error('le serveur ne démarre pas')));
  });
  const base = `http://127.0.0.1:${port}`;
  const res = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Test', layout: 'cards', apps: [], auth: { mode, password: 'motdepasse' } }),
  });
  assert.equal(res.status, 200, await res.text());
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  return {
    get: (headers = { cookie }) => fetch(`${base}/api/updates`, { headers }),
    post: (id, headers = {}) =>
      fetch(`${base}/api/updates${id ? `/${id}` : ''}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: '{}' }),
    stop: () => new Promise((resolve) => child.once('exit', resolve) && child.kill()),
  };
}

let root, status, requests, server;

const project = (id, lines) => writeFile(path.join(status, `${id}.status`), `${lines.join('\n')}\n`);

before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'forge-api-'));
  status = path.join(root, 'updates/status');
  requests = path.join(root, 'updates/requests');
  server = await startServer(root, { mode: 'password' });
});

after(async () => {
  await server?.stop();
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await rm(path.join(root, 'updates'), { recursive: true, force: true });
  await mkdir(status, { recursive: true });
  await mkdir(requests);
  await writeFile(path.join(status, 'heartbeat'), `${now()}\n`);
  await project('home', ['name=Ma page', 'dir=/srv/home', 'state=ok', 'step=', 'finished=', 'behind=2', 'checked=1700000000', 'error=', 'commit=Un = deux', 'commit=<b>Trois</b>']);
  await project('forgeyard', ['name=Forgeyard', 'dir=/srv/fy', 'state=failed', 'step=build', 'finished=1700000100', 'behind=0', 'checked=1700000000', 'error=', 'log=$ docker compose build', 'log=', 'log=boum']);
});

test('l’admin voit les projets, leurs commits et leur journal', async () => {
  const res = await server.get();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), {
    available: true,
    projects: [
      { id: 'forgeyard', name: 'Forgeyard', dir: '/srv/fy', self: false, state: 'failed', step: 'build', behind: 0, commits: [], error: null, log: '$ docker compose build\n\nboum', checkedAt: 1700000000000, finishedAt: 1700000100000 },
      { id: 'home', name: 'Ma page', dir: '/srv/home', self: true, state: 'ok', step: null, behind: 2, commits: ['Un = deux', '<b>Trois</b>'], error: null, log: '', checkedAt: 1700000000000, finishedAt: null },
    ],
  });
});

test('un visiteur reçoit 403, en lecture comme en écriture', async () => {
  assert.equal((await server.get({})).status, 403);
  assert.equal((await server.post('home', { cookie: '' })).status, 403);
  assert.deepEqual(await readdir(requests), []);
});

test('sans protection de la page, tout le monde reçoit 403', async (t) => {
  const open = await startServer(root, { mode: 'none' });
  t.after(open.stop);
  assert.equal((await open.get()).status, 403);
  assert.equal((await open.post('home')).status, 403);
  assert.deepEqual(await readdir(requests), []);
});

test('sans UPDATES_DIR, la fonction est indisponible sans erreur', async (t) => {
  const plain = await startServer(root, { mode: 'password', updates: null });
  t.after(plain.stop);
  assert.deepEqual(await (await plain.get()).json(), { available: false, projects: [] });
  assert.equal((await plain.post('home')).status, 503);
});

test('script muet ou dossier vide : indisponible, et aucune demande déposée', async () => {
  await writeFile(path.join(status, 'heartbeat'), `${now() - 600}\n`);
  assert.deepEqual(await (await server.get()).json(), { available: false, projects: [] });
  assert.equal((await server.post('home')).status, 503);
  await rm(path.join(status, 'heartbeat'));
  assert.deepEqual(await (await server.get()).json(), { available: false, projects: [] });
  assert.deepEqual(await readdir(requests), []);
});

test('la demande est un fichier vide au nom du projet, puis tout est refusé tant qu’elle attend', async () => {
  const res = await server.post('home');
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { id: 'home', state: 'pending' });
  assert.deepEqual(await readdir(requests), ['home']);
  assert.equal(await readFile(path.join(requests, 'home'), 'utf8'), '');
  const { projects } = await (await server.get()).json();
  assert.equal(projects.find((p) => p.id === 'home').state, 'pending');
  assert.equal((await server.post('home')).status, 409);
  assert.equal((await server.post('forgeyard')).status, 409);
  assert.deepEqual(await readdir(requests), ['home']);
});

test('un dossier piégé dans requests/ ne bloque pas les autres projets', async () => {
  await mkdir(path.join(requests, 'home/x'), { recursive: true });
  assert.equal((await server.post('forgeyard')).status, 202);
});

test('refus pendant une mise à jour en cours', async () => {
  await project('forgeyard', ['name=Forgeyard', 'dir=/srv/fy', 'state=running', 'step=build', 'behind=0']);
  assert.equal((await server.post('home')).status, 409);
  assert.deepEqual(await readdir(requests), []);
});

test('identifiant inconnu ou piégé : 404, rien n’est écrit', async () => {
  for (const id of ['inconnu', 'Home', 'home.status', 'heartbeat', '..%2Fstatus%2Fhome', '..%2F..%2Fx', 'home%00', '%2Fetc%2Fpasswd', 'home%0A']) {
    assert.equal((await server.post(id)).status, 404, id);
  }
  assert.deepEqual(await readdir(requests), []);
  assert.deepEqual((await readdir(root)).filter((f) => f === 'x'), []);
});

test('seul application/json est accepté, pour forcer un preflight', async () => {
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'text/plain; application/json', '']) {
    assert.equal((await server.post('home', { 'content-type': type })).status, 415, type);
  }
  assert.deepEqual(await readdir(requests), []);
});

test('rechercher les mises à jour dépose _check, sans bloquer ni être un projet', async () => {
  assert.equal((await server.post('')).status, 202);
  assert.deepEqual(await readdir(requests), ['_check']);
  assert.equal((await server.post('')).status, 202);
  assert.equal((await server.post('_check')).status, 404);
  assert.equal((await server.post('', { cookie: '' })).status, 403);
  assert.equal((await server.post('', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await server.post('home')).status, 202);
});

test('requests/ non accessible en écriture : message clair', { skip: process.getuid?.() === 0 }, async () => {
  await chmod(requests, 0o500);
  const res = await server.post('home');
  await chmod(requests, 0o700);
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /requests/);
});
