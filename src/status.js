// Statut des apps en mots (sans JSX, donc testable avec node).
const SLOW_MS = 1000;

// up | slow | down | pending (pas encore vérifiée)
export function statusOf(app) {
  if (!app.status) return 'pending';
  if (app.status === 'down') return 'down';
  return app.responseTime > SLOW_MS ? 'slow' : 'up';
}

export const STATUS_LABEL = { up: 'en ligne', slow: 'lente', down: 'hors ligne', pending: 'vérification…' };

export function since(ts, now = Date.now()) {
  const min = Math.round((now - ts) / 60_000);
  if (min < 1) return 'depuis moins d’une minute';
  if (min < 60) return `depuis ${min} min`;
  return `depuis ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

// Ligne sous le nom de l'app : la description tant que tout va bien, le problème sinon.
export function statusText(app, now) {
  const status = statusOf(app);
  if (status === 'down') return `Hors ligne${app.downSince ? ` ${since(app.downSince, now)}` : ''}`;
  if (status === 'slow') return `Lente, ${(app.responseTime / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
  return app.description;
}

// « A, B et C sont hors ligne », ou null si tout répond.
export function downSentence(apps) {
  const names = apps.filter((a) => a.status === 'down').map((a) => a.name);
  if (!names.length) return null;
  return `${new Intl.ListFormat('fr').format(names)} ${names.length > 1 ? 'sont' : 'est'} hors ligne`;
}

// La vérification la plus ancienne : l'heure affichée est ainsi vraie pour toutes les apps.
export function lastCheckOf(apps) {
  const times = apps.map((a) => a.checkedAt).filter(Boolean);
  return times.length ? new Date(Math.min(...times)) : null;
}
