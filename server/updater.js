import { lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isAdmin } from './auth.js';
import { loadConfig } from './store.js';

// Mises à jour des projets du serveur, faites par updater/forge-updater.sh sur l'hôte.
// Ici, ni Docker, ni git, ni commande : on lit status/ et on dépose un fichier vide requests/<id>.
//
// GET /api/updates → 200
//   { available: boolean,      false : UPDATES_DIR absent ou script muet (projects est alors vide)
//     projects: [{
//       id, name, dir,         chaînes
//       self,                  true : ce projet est cette page (UPDATES_SELF), elle va redémarrer
//       state,                 'ok' | 'pending' (demandée) | 'running' | 'failed' (réessayable, même si behind = 0)
//       step,                  'pull' | 'build' | 'restart' | 'check', ou null hors running/failed
//       behind,                nombre de commits de retard
//       commits,               leurs titres, du plus récent au plus ancien (50 au plus)
//       error,                 échec de la dernière vérification git, ou null
//       log,                   journal de la dernière mise à jour ('' si aucune), rempli en direct
//       checkedAt, finishedAt  dates en ms, ou null
//     }] }
// POST /api/updates (content-type application/json) → 202 {} : cherche les nouveaux commits, checkedAt avance ensuite.
// POST /api/updates/:id (content-type application/json) → 202 { id, state: 'pending' }
// Erreurs : 403 pas admin ou page sans protection ; et avec { error } : 404 projet inconnu,
//   409 mise à jour déjà en cours ou demandée (tous projets confondus), 415 pas du JSON, 503 indisponible.

const DIR = process.env.UPDATES_DIR;
const SELF = process.env.UPDATES_SELF;
// Assez long pour un script lancé chaque minute par cron.
const SILENT_AFTER_MS = 3 * 60_000;
// Hors de l'alphabet des identifiants : ne peut pas être un projet.
const CHECK_REQUEST = '_check';
const STATUS_FILE = /^([a-z0-9-]{1,64})\.status$/;
const STATES = ['ok', 'running', 'failed'];
const STEPS = ['pull', 'build', 'restart', 'check'];

const toMs = (seconds) => Number(seconds) * 1000 || null;

// Une ligne par champ, `clé=valeur` ; `commit` et `log` se répètent.
function parseStatus(text) {
  const fields = {};
  const commits = [];
  const log = [];
  for (const line of text.split('\n')) {
    const i = line.indexOf('=');
    if (i < 0) continue;
    const [key, value] = [line.slice(0, i), line.slice(i + 1)];
    if (key === 'commit') commits.push(value);
    else if (key === 'log') log.push(value);
    else fields[key] = value;
  }
  const state = STATES.includes(fields.state) ? fields.state : 'ok';
  return {
    name: fields.name || '',
    dir: fields.dir || '',
    state,
    step: state !== 'ok' && STEPS.includes(fields.step) ? fields.step : null,
    behind: Number.parseInt(fields.behind, 10) || 0,
    commits,
    error: fields.error || null,
    log: log.join('\n'),
    checkedAt: toMs(fields.checked),
    finishedAt: toMs(fields.finished),
  };
}

async function readProject(id) {
  // Seul un fichier compte : le script ignore les dossiers, un dossier piégé bloquerait tous les projets.
  // La demande avant l'état : le script écrit « running » avant de la supprimer, on ne rate donc jamais les deux.
  const requested = await lstat(path.join(DIR, 'requests', id)).then((s) => s.isFile(), () => false);
  const status = parseStatus(await readFile(path.join(DIR, 'status', `${id}.status`), 'utf8'));
  if (requested && status.state !== 'running') Object.assign(status, { state: 'pending', step: null });
  return { id, self: id === SELF, ...status };
}

// Projets déclarés sur l'hôte, ou null si le script n'est pas installé ou ne donne plus signe de vie.
async function readProjects() {
  if (!DIR) return null;
  try {
    const heartbeat = toMs(await readFile(path.join(DIR, 'status', 'heartbeat'), 'utf8'));
    if (!heartbeat || Date.now() - heartbeat > SILENT_AFTER_MS) return null;
    const ids = (await readdir(path.join(DIR, 'status'))).map((f) => f.match(STATUS_FILE)?.[1]).filter(Boolean);
    return await Promise.all(ids.sort().map(readProject));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`Mises à jour indisponibles : ${err.message}`);
    return null;
  }
}

// Sans protection, tout visiteur serait admin : la fonction reste fermée.
async function ownerOnly(req, res, next) {
  const cfg = await loadConfig();
  if (!cfg || cfg.auth.mode === 'none' || !isAdmin(req, cfg)) return res.sendStatus(403);
  next();
}

const fail = (res, status, error) => res.status(status).json({ error });

// Les autres apps du même domaine reçoivent aussi le cookie : exiger du JSON force un preflight, qu'elles ratent.
function jsonOnly(req, res, next) {
  const type = (req.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return fail(res, 415, 'Requête JSON attendue');
  next();
}

// Dépose une demande vide ; onExists répond si elle attend déjà.
async function sendRequest(res, name, body, onExists) {
  try {
    await writeFile(path.join(DIR, 'requests', name), '', { flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') return onExists();
    console.error(`Demande de mise à jour : ${err.message}`);
    return fail(res, 503, 'Impossible d’écrire dans requests/, vérifie les droits du dossier');
  }
  res.status(202).json(body);
}

const SILENT = 'Le script de mise à jour ne répond pas';

export function updaterRoutes(app) {
  app.get('/api/updates', ownerOnly, async (req, res) => {
    const projects = await readProjects();
    res.set('cache-control', 'no-store').json({ available: Boolean(projects), projects: projects ?? [] });
  });

  app.post('/api/updates', ownerOnly, jsonOnly, async (req, res) => {
    if (!(await readProjects())) return fail(res, 503, SILENT);
    await sendRequest(res, CHECK_REQUEST, {}, () => res.status(202).json({}));
  });

  app.post('/api/updates/:id', ownerOnly, jsonOnly, async (req, res) => {
    const projects = await readProjects();
    if (!projects) return fail(res, 503, SILENT);
    const project = projects.find((p) => p.id === req.params.id);
    if (!project) return fail(res, 404, 'Projet inconnu');
    const busy = 'Une mise à jour est déjà en cours ou demandée';
    if (projects.some((p) => p.state === 'running' || p.state === 'pending')) return fail(res, 409, busy);

    await sendRequest(res, project.id, { id: project.id, state: 'pending' }, () => fail(res, 409, busy));
  });
}
