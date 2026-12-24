import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.resolve(import.meta.dirname, '../updater/forge-updater.sh');

// Faux docker : note chaque appel et obéit aux fichiers posés dans $FAKE.
const DOCKER = `#!/bin/bash
echo "$PWD: $*" >> "$FAKE/calls"
case "$*" in
  'compose build')
    [ -f "$FAKE/build.sh" ] && . "$FAKE/build.sh"
    echo built ;;
  'compose up -d') echo started ;;
  'compose config --services') echo web ;;
  'compose ps -a -q') echo c1 ;;
  inspect*) cat "$FAKE/inspect" ;;
  *) echo "appel inattendu : $*"; exit 9 ;;
esac
`;
const HEALTHY = 'web|False|running|0|healthy|2024-01-01\n';

let root, dir, bin, shared, conf, up, work;
const children = new Set();

const at = (...p) => path.join(dir, ...p);
const env = (extra) => ({
  ...process.env,
  PATH: `${bin}:${process.env.PATH}`,
  HOME: dir,
  TMPDIR: at('tmp'),
  FAKE: at('fake'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  FORGE_SETTLE: '0',
  FORGE_CHECK_TIMEOUT: '1',
  ...extra,
});
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env: env(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (extra) => spawnSync('bash', [SCRIPT, '--once', conf, shared], { env: env(extra), encoding: 'utf8', timeout: 20_000 });
const start = (extra) => {
  const child = spawn('bash', [SCRIPT, conf, shared], { env: env(extra), stdio: 'ignore' });
  children.add(child);
  return child;
};
const calls = () => (existsSync(at('fake/calls')) ? readFileSync(at('fake/calls'), 'utf8') : '');
const request = (id) => writeFileSync(path.join(shared, 'requests', id), '');

function commit(title) {
  writeFileSync(path.join(up, 'fichier'), title);
  git(up, 'add', '-A');
  git(up, 'commit', '-qm', title);
}

function status(id = 'app') {
  const out = { commit: [], log: [] };
  for (const line of readFileSync(path.join(shared, 'status', `${id}.status`), 'utf8').trimEnd().split('\n')) {
    const i = line.indexOf('=');
    const [k, v] = [line.slice(0, i), line.slice(i + 1)];
    if (Array.isArray(out[k])) out[k].push(v);
    else out[k] = v;
  }
  return { ...out, log: out.log.join('\n') };
}

async function until(check, what) {
  for (let i = 0; i < 200; i++) {
    try {
      if (check()) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`jamais arrivé : ${what}`);
}

before(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'forge-updater-')));
});
after(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
beforeEach((t) => {
  dir = path.join(root, String(n++));
  [bin, shared, up, work] = [at('bin'), at('partage'), at('amont'), at('projet')];
  for (const d of [bin, up, at('tmp'), at('fake'), path.join(shared, 'requests'), path.join(shared, 'status')]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(bin, 'docker'), DOCKER, { mode: 0o755 });
  writeFileSync(at('fake/inspect'), HEALTHY);
  git(up, 'init', '-q', '-b', 'main');
  commit('Départ');
  git(dir, 'clone', '-q', up, work);
  conf = at('projets.conf');
  writeFileSync(conf, `# mes projets\n\napp|Mon App|${work}\n`);
});

test('compte les commits de retard sans rien mettre à jour', () => {
  commit('Un = deux');
  commit('Trois');
  const res = run();
  assert.equal(res.status, 0, res.stderr);
  const s = status();
  assert.deepEqual([s.name, s.dir, s.state, s.behind, s.commit], ['Mon App', work, 'ok', '2', ['Trois', 'Un = deux']]);
  assert.ok(Math.abs(Date.now() / 1000 - Number(readFileSync(path.join(shared, 'status/heartbeat'), 'utf8'))) < 20);
  assert.equal(calls(), '');
});

test('une demande déroule pull, build, restart et check', () => {
  commit('Nouveau');
  request('app');
  const res = run();
  assert.equal(res.status, 0, res.stderr);
  const s = status();
  assert.deepEqual([s.state, s.behind, s.commit], ['ok', '0', []]);
  assert.match(s.log, /\$ git pull --ff-only[\s\S]*\$ docker compose build\nbuilt\n\$ docker compose up -d\nstarted/);
  assert.ok(Number(s.finished) > 0);
  assert.equal(git(work, 'log', '-1', '--format=%s'), 'Nouveau');
  assert.deepEqual(calls().trim().split('\n').slice(0, 2), [`${work}: compose build`, `${work}: compose up -d`]);
  assert.deepEqual(readdirSync(path.join(shared, 'requests')), []);
});
