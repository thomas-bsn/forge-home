import { checkApp } from './status.js';
import { loadConfig } from './store.js';

const CHECK_EVERY_MS = 30_000;
const FORCE_EVERY_MS = 5_000;
const HISTORY_LENGTH = 20;

// Dernier résultat et historique par URL d'app, en mémoire : tout repart de zéro au redémarrage.
const known = new Map();
// Vérifications en cours par URL d'app, partagées entre tous les demandeurs.
const pending = new Map();

// Le serveur vérifie l'URL interne si elle existe ; le navigateur, lui, ouvre toujours `url`.
const targetOf = (app) => app.checkUrl || app.url;

function check(app) {
  const target = targetOf(app);
  const current = pending.get(app.url);
  if (current?.target === target) return current.promise;

  const job = { target };
  job.promise = checkApp({ url: target }).then((result) => {
    const previous = known.get(app.url);
    const entry = {
      target,
      result,
      history: [...(previous?.history ?? []), { status: result.status, responseTime: result.responseTime }].slice(-HISTORY_LENGTH),
      downSince: result.status === 'down' ? (previous?.downSince ?? Date.now()) : null,
      checkedAt: Date.now(),
    };
    // Si l'URL de vérification a changé entre-temps, ce résultat est périmé : on ne le garde pas.
    if (pending.get(app.url) === job) {
      pending.delete(app.url);
      known.set(app.url, entry);
    }
    return entry;
  });
  pending.set(app.url, job);
  return job.promise;
}

async function checkAll() {
  // La config complète, apps secrètes comprises : le ménage ne doit oublier que les apps supprimées.
  const apps = (await loadConfig())?.apps ?? [];
  const urls = new Set(apps.map((a) => a.url));
  for (const url of known.keys()) if (!urls.has(url)) known.delete(url);
  await Promise.all(apps.map(check));
}

// Une seule passe à la fois : qui arrive pendant une passe attend celle-ci.
let pass = null;
const runPass = () => (pass ??= checkAll().finally(() => (pass = null)));

// Dernier résultat connu des apps ; seules celles jamais vérifiées à cette adresse le sont maintenant.
export function appStatuses(apps) {
  return Promise.all(
    apps.map(async (app) => {
      const last = known.get(app.url);
      const { result, history, downSince, checkedAt } = last?.target === targetOf(app) ? last : await check(app);
      return { ...result, history, downSince, checkedAt };
    }),
  );
}

// Passe demandée à la main : au plus une toutes les 5 s, tous clients confondus.
let lastForced = -Infinity;
export async function forcePass() {
  if (!pass) {
    if (performance.now() - lastForced < FORCE_EVERY_MS) return;
    lastForced = performance.now();
  }
  await runPass();
}

// Vérifie toutes les apps dès le démarrage puis en continu, même sans visiteur.
export function startMonitor() {
  // Config illisible : on le signale et on garde les derniers résultats, la passe suivante réessaiera.
  const tick = () => runPass().catch((err) => console.error(`Vérification des apps : ${err.message}`));
  tick();
  setInterval(tick, CHECK_EVERY_MS);
}
