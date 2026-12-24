// Suivi des mises à jour (sans JSX, donc testable avec node). Format des projets : server/updater.js.
const LOST_AFTER_MS = 2 * 60_000;

// failingSince : début de la coupure en cours. stale : la page affichée est plus vieille que le serveur.
export const IDLE = { available: false, projects: [], self: null, denied: false, failingSince: null, lost: false, stale: false };

export const isBusy = (p) => p.state === 'pending' || p.state === 'running';

// Texte du bouton d'en-tête, ou null s'il n'y a rien à faire.
export function updatesLabel(projects) {
  if (projects.some(isBusy)) return 'Mise à jour en cours';
  const todo = projects.filter((p) => p.behind > 0 || p.state === 'failed').length;
  if (!todo) return null;
  return todo > 1 ? `${todo} mises à jour` : '1 mise à jour';
}

export const isSelfBusy = ({ projects }) => projects.some((p) => p.self && isBusy(p));

export const isRestarting = (state) => state.failingSince !== null && isSelfBusy(state);

// État suivant après une réponse ({ data }) ou un échec ({ error }) de GET /api/updates.
export function nextUpdates(prev, { data, error }, now) {
  // Pendant notre propre redémarrage, un 403 vient du proxy : la session, elle, survit.
  if ((error?.status === 401 || error?.status === 403) && !isSelfBusy(prev)) return { ...IDLE, denied: true, stale: prev.stale };
  if (error) {
    // Tout autre échec compte comme une coupure : sans le conteneur, un reverse proxy répond 404 ou 502.
    const failingSince = prev.failingSince ?? now;
    return { ...prev, failingSince, lost: now - failingSince >= LOST_AFTER_MS };
  }
  const self = data.projects.find((p) => p.self) ?? prev.self;
  const updated = prev.self !== null && self.state === 'ok' && self.finishedAt !== prev.self.finishedAt;
  return { ...IDLE, ...data, self, stale: prev.stale || updated };
}

// Délai avant la prochaine interrogation. open : le tiroir est affiché.
export function nextDelay({ projects, lost }, open) {
  if (lost) return 10_000;
  if (projects.some(isBusy)) return 2000;
  return open ? 15_000 : 5 * 60_000;
}
