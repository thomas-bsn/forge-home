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
  inspect*) sed "s/HASARD/$RANDOM$RANDOM/" "$FAKE/inspect" ;;
  *) echo "appel inattendu : $*"; exit 9 ;;
esac
`;
const HEALTHY = 'web|False|running|0|healthy|2024-01-01\n';

let root, dir, bin, shared, conf, up, work;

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
const start = (extra) => spawn('bash', [SCRIPT, conf, shared], { env: env(extra), stdio: 'ignore' });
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
beforeEach(() => {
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

test('build en échec : réessayable même sans commit de retard', () => {
  commit('Nouveau');
  request('app');
  writeFileSync(at('fake/build.sh'), 'echo "boum" >&2; exit 1');
  run();
  const s = status();
  assert.deepEqual([s.state, s.step, s.behind], ['failed', 'build', '0']);
  assert.match(s.log, /boum/);
  assert.doesNotMatch(calls(), /up -d/);

  run(); // un passage sans demande ne relance rien et garde l'échec
  assert.equal(status().state, 'failed');
  assert.match(status().log, /boum/);

  rmSync(at('fake/build.sh'));
  request('app');
  run();
  assert.deepEqual([status().state, status().step], ['ok', '']);
});

test('pull impossible : échec à cette étape, rien n’est construit', () => {
  commit('Nouveau');
  writeFileSync(path.join(work, 'fichier'), 'modifié sur place');
  request('app');
  run();
  const s = status();
  assert.deepEqual([s.state, s.step, s.behind], ['failed', 'pull', '1']);
  assert.match(s.log, /overwritten by merge/);
  assert.equal(calls(), '');
  assert.equal(readFileSync(path.join(work, 'fichier'), 'utf8'), 'modifié sur place');
});

test('dépôt amont injoignable : erreur signalée, sans mise en échec', () => {
  rmSync(up, { recursive: true });
  run();
  assert.equal(status().state, 'ok');
  assert.match(status().error, /^fatal/);
});

test('conteneurs malades, arrêtés ou absents : échec à la vérification', () => {
  for (const [inspect, message] of [
    ['web|False|running|0|unhealthy|x\n', /web : running, unhealthy/],
    ['web|False|restarting|1||x\n', /web : restarting \(code 1\)/],
    ['web|False|exited|0||x\n', /Aucun conteneur/],
    ['web|True|running|0||x\n', /Aucun conteneur/],
  ]) {
    writeFileSync(at('fake/inspect'), inspect);
    request('app');
    run();
    assert.deepEqual([status().state, status().step], ['failed', 'check'], inspect);
    assert.match(status().log, message);
  }
});

test('conteneur qui redémarre en boucle : jamais déclaré stable', () => {
  writeFileSync(at('fake/inspect'), 'web|False|running|0||HASARD\n');
  request('app');
  run({ FORGE_SETTLE: '1', FORGE_CHECK_TIMEOUT: '3' });
  assert.deepEqual([status().state, status().step], ['failed', 'check']);
  assert.match(status().log, /pas restés stables/);
});

test('restes de `compose run` et anciens services ignorés', () => {
  writeFileSync(at('fake/inspect'), `${HEALTHY}web|True|exited|1||x\nancien|False|exited|137||x\n`);
  request('app');
  run();
  assert.equal(status().state, 'ok');
});

test('une commande bloquée est arrêtée avec toute sa descendance', async () => {
  writeFileSync(at('fake/build.sh'), 'sleep 60 & echo $! > "$FAKE/pid"; wait');
  request('app');
  run({ FORGE_BUILD_TIMEOUT: '1' });
  assert.deepEqual([status().state, status().step], ['failed', 'build']);
  assert.match(status().log, /Délai dépassé/);
  await until(() => {
    try {
      process.kill(Number(readFileSync(at('fake/pid'), 'utf8')), 0);
      return false;
    } catch {
      return true;
    }
  }, 'arrêt du processus petit-enfant');
});

test('journal borné, nettoyé, sans identifiants d’URL', () => {
  writeFileSync(at('fake/build.sh'), `
    for i in $(seq 1 3000); do echo "ligne $i https://moi:jeton$i@exemple.fr/depot"; done
    printf '\\033[31mrouge\\033[0m\\a\\n'
    printf '%0900d\\n' 0
    echo "state=ok"`);
  request('app');
  run();
  const raw = readFileSync(path.join(shared, 'status/app.status'), 'utf8');
  assert.doesNotMatch(raw, /jeton|moi:|\u001b|\u0007/);
  assert.match(raw, /https:\/\/\*\*\*@exemple\.fr/);
  assert.match(raw, /^log=rouge$/m);
  assert.match(raw, /^log=state=ok$/m);
  assert.ok(raw.split('\n').length < 220);
  assert.ok(Math.max(...raw.split('\n').map((l) => l.length)) <= 504);
});

test('titre de commit hostile : une seule ligne `commit=`', () => {
  commit('$(touch $FAKE/pirate) `touch $FAKE/pirate`\u001b[31m\rstate=failed');
  run();
  const s = status();
  assert.equal(s.state, 'ok');
  assert.equal(s.commit[0], '$(touch $FAKE/pirate) `touch $FAKE/pirate`');
  assert.ok(!existsSync(at('fake/pirate')));
});

test('requests/ hostile : seuls les identifiants connus comptent, rien n’est lu ni suivi', () => {
  const req = path.join(shared, 'requests');
  const precious = at('precieux');
  mkdirSync(precious);
  writeFileSync(path.join(precious, 'fichier'), 'intact');
  for (const name of ['autre', '$(touch pirate)', ';touch pirate', '-rf', 'app;id', 'app.status', '*']) writeFileSync(path.join(req, name), 'rm -rf /');
  symlinkSync(precious, path.join(req, 'lien'));
  run();
  assert.equal(calls(), '');
  assert.equal(readdirSync(req).length, 8);

  // Un lien au bon nom vaut une demande : il est supprimé, sa cible reste intacte.
  for (const target of [precious, path.join(precious, 'fichier'), '/nulle/part']) {
    rmSync(at('fake/calls'), { force: true });
    symlinkSync(target, path.join(req, 'app'));
    run();
    assert.match(calls(), /up -d/);
    assert.ok(!readdirSync(req).includes('app'));
    assert.equal(readFileSync(path.join(precious, 'fichier'), 'utf8'), 'intact');
  }

  // Un tube nommé bloquerait un script qui le lirait.
  execFileSync('mkfifo', [path.join(req, 'app')]);
  assert.equal(run().status, 0);
  assert.ok(!readdirSync(req).includes('app'));
});

test('une demande qu’on ne peut pas supprimer ne lance rien', { skip: process.getuid() === 0 }, () => {
  const req = path.join(shared, 'requests');
  mkdirSync(path.join(req, 'app/plein'), { recursive: true });
  run();
  assert.equal(calls(), '');
  assert.equal(status().state, 'ok');
  rmSync(path.join(req, 'app'), { recursive: true });

  request('app');
  chmodSync(req, 0o500);
  const res = run();
  chmodSync(req, 0o700);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /accessible en écriture/);
  assert.equal(calls(), '');
});

test('suppression refusée en cours de route (sticky bit…) : échec, aucune commande', () => {
  writeFileSync(path.join(bin, 'rm'), '#!/bin/bash\ncase "$*" in */requests/*) exit 1 ;; esac\nexec /bin/rm "$@"\n', { mode: 0o755 });
  commit('Nouveau');
  request('app');
  run();
  assert.equal(status().state, 'failed');
  assert.match(status().log, /Demande impossible à supprimer/);
  assert.equal(calls(), '');
  assert.notEqual(git(work, 'log', '-1', '--format=%s'), 'Nouveau');
});

test('la config est lue comme des données et refusée si elle est mal formée', () => {
  writeFileSync(conf, `app|$(touch "$FAKE/pirate") \`touch $FAKE/pirate\`|${work}\r\n`);
  assert.equal(run().status, 0);
  assert.equal(status().name, '$(touch "$FAKE/pirate") `touch $FAKE/pirate`');
  assert.equal(status().dir, work);
  assert.ok(!existsSync(at('fake/pirate')));
  for (const bad of ['../x|X|/x', 'App|X|/x', 'é|X|/x', 'app|X|relatif', 'app||/x', 'app|X|/x\napp|Y|/y', '# rien']) {
    writeFileSync(conf, bad);
    assert.equal(run().status, 1, bad);
  }
  const inside = path.join(shared, 'requests/projets.conf');
  writeFileSync(inside, `app|X|${work}\n`);
  const res = spawnSync('bash', [SCRIPT, '--once', inside, shared], { env: env(), encoding: 'utf8' });
  assert.match(res.stderr, /hors du dossier partagé/);
});

test('un statut falsifié n’exécute rien', () => {
  const evil = 'x[$(touch $FAKE/pirate)]';
  writeFileSync(path.join(shared, 'status/heartbeat'), evil);
  symlinkSync(evil, path.join(shared, 'status/.lock'));
  writeFileSync(path.join(shared, 'status/app.status'), `state=${evil}\nbehind=${evil}\nchecked=${evil}\nfinished=${evil}\nstep=${evil}\n`);
  const res = run();
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!existsSync(at('fake/pirate')));
  assert.equal(status().behind, '0');
});

test('une recherche demandée trouve les nouveaux commits sans attendre, et sans mettre à jour', () => {
  run();
  commit('Nouveau');
  run();
  assert.equal(status().behind, '0');
  request('_check');
  run();
  assert.deepEqual([status().behind, status().commit], ['1', ['Nouveau']]);
  assert.ok(!existsSync(path.join(shared, 'requests/_check')));
  assert.equal(calls(), '');
});

test('une recherche piégée (lien) est retirée sans être suivie', () => {
  const target = at('cible');
  writeFileSync(target, 'intact');
  symlinkSync(target, path.join(shared, 'requests/_check'));
  run();
  assert.ok(!readdirSync(path.join(shared, 'requests')).includes('_check'));
  assert.equal(readFileSync(target, 'utf8'), 'intact');
});

test('un projet retiré de la config disparaît du statut', () => {
  writeFileSync(path.join(shared, 'status/ancien.status'), 'name=Ancien\n');
  run();
  assert.ok(!existsSync(path.join(shared, 'status/ancien.status')));
});

test('en boucle : statut « running » en direct, une seule instance, arrêt brutal récupéré', async (t) => {
  writeFileSync(at('fake/build.sh'), 'echo "en cours"; sleep 30 & echo $! > "$FAKE/pid"; wait');
  const child = start({ FORGE_INTERVAL: '0.1' });
  t.after(() => child.kill('SIGKILL'));
  await until(() => status().state === 'ok', 'démarrage');
  request('app');
  await until(() => status().state === 'running' && status().step === 'build' && status().log.includes('en cours'), 'journal en direct');
  assert.equal(statSync(path.join(shared, 'status/app.status')).mode & 0o777, 0o644);

  const second = spawnSync('bash', [SCRIPT, conf, shared], { env: env(), encoding: 'utf8' });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /déjà lancé/);
  assert.equal(run().status, 0);
  assert.equal(status().state, 'running');

  child.kill('SIGKILL');
  await new Promise((r) => child.once('exit', r));
  process.kill(Number(readFileSync(at('fake/pid'), 'utf8')));
  assert.equal(status().state, 'running');
  run();
  assert.deepEqual([status().state, status().step], ['failed', 'build']);
  assert.match(status().log, /en cours[\s\S]*interrompue/);
});

test('arrêt propre : la commande en cours est arrêtée et le verrou rendu', async () => {
  writeFileSync(at('fake/build.sh'), 'sleep 30 & echo $! > "$FAKE/pid"; wait');
  const child = start({ FORGE_INTERVAL: '0.1' });
  await until(() => status().state === 'ok', 'démarrage');
  request('app');
  await until(() => Number(readFileSync(at('fake/pid'), 'utf8')) > 0, 'build lancé');
  child.kill('SIGTERM');
  await new Promise((r) => child.once('exit', r));
  assert.throws(() => process.kill(Number(readFileSync(at('fake/pid'), 'utf8')), 0));
  assert.ok(!readdirSync(path.join(shared, 'status')).includes('.lock'));
  assert.deepEqual(readdirSync(at('tmp')), []);
});
