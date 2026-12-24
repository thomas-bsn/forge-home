import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import Drawer from './settings/Drawer.jsx';
import { IDLE, isBusy, isRestarting, nextDelay, nextUpdates } from './updates.js';

const STEPS = [
  { id: 'pull', label: 'Récupérer le code' },
  { id: 'build', label: 'Construire la nouvelle version' },
  { id: 'restart', label: 'Redémarrer' },
  { id: 'check', label: 'Vérifier que l’app tourne' },
];
const FIRST_COMMITS = 5;
// Plus d'une minute : le script peut être lancé par cron.
const SEARCH_TIMEOUT_MS = 90_000;

export function useUpdates(enabled, open) {
  const [state, setState] = useState(IDLE);
  const lastCall = useRef(0);

  const load = useCallback(async () => {
    const call = ++lastCall.current;
    // Pendant un redémarrage, une requête peut rester sans réponse au lieu d'échouer.
    const event = await api('/api/updates', { signal: AbortSignal.timeout(10_000) }).then(
      // Un proxy peut répondre 200 avec sa propre page : ce n'est pas notre API.
      (data) => (data?.projects ? { data } : { error: new Error('Réponse inattendue') }),
      (error) => ({ error }),
    );
    // Une réponse plus ancienne que la dernière demande ferait revenir l'affichage en arrière.
    if (call === lastCall.current) setState((prev) => nextUpdates(prev, event, Date.now()));
    return event.data;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    return () => {
      lastCall.current++;
      setState(IDLE);
    };
  }, [enabled]);

  useEffect(() => {
    if (enabled) load();
  }, [enabled, open, load]);

  // Chaque réponse change l'état, donc programme la suivante.
  useEffect(() => {
    if (!enabled) return;
    const id = setTimeout(load, nextDelay(state, open));
    return () => clearTimeout(id);
  }, [enabled, open, state, load]);

  return { ...state, load, settled: !enabled || state !== IDLE };
}

// Bandeau en bas de page, par-dessus le tiroir : la page se met à jour elle-même.
export function RestartBanner({ updates, editing }) {
  let text = null;
  if (updates.stale) text = `La page a été mise à jour. ${editing ? 'Elle se rechargera quand tu auras enregistré ou fermé l’éditeur.' : 'Rechargement…'}`;
  else if (updates.lost && isRestarting(updates)) text = 'La page ne répond plus depuis 2 minutes. Sur le serveur, regarde « docker compose logs ». Nouvel essai toutes les 10 s.';
  else if (isRestarting(updates)) text = 'La page redémarre, reconnexion en cours…';
  return text && <div className="restart-banner" role="status">{text}</div>;
}

const commitCount = (n) => `${n} commit${n > 1 ? 's' : ''} à récupérer`;

function summaryOf({ state, step, behind, error }) {
  if (state === 'pending') return 'Demande envoyée, en attente du serveur…';
  if (state === 'running') return 'Mise à jour en cours';
  if (state === 'failed') {
    return step === 'restart' || step === 'check'
      ? 'La mise à jour a échoué. L’app est peut-être arrêtée, regarde le journal.'
      : 'La mise à jour a échoué. L’ancienne version n’a pas été touchée.';
  }
  if (behind) return commitCount(behind);
  return error ? 'État inconnu' : 'À jour';
}

function Commits({ commits }) {
  const list = (items) => (
    <ul>
      {items.map((title, i) => (
        <li key={i}>{title}</li>
      ))}
    </ul>
  );
  const more = commits.slice(FIRST_COMMITS);
  return (
    <>
      {list(commits.slice(0, FIRST_COMMITS))}
      {more.length > 0 && (
        <details>
          <summary>Voir les commits plus anciens ({more.length})</summary>
          {list(more)}
        </details>
      )}
    </>
  );
}

function Steps({ state, step }) {
  const current = STEPS.findIndex((s) => s.id === step);
  return (
    <ol className="update-steps">
      {STEPS.map((s, i) => (
        <li
          key={s.id}
          className={i < current ? 'done' : i === current ? (state === 'failed' ? 'failed' : 'current') : ''}
          aria-current={i === current ? 'step' : undefined}
        >
          {s.label}
          {i === current && state === 'failed' && ' : échec'}
        </li>
      ))}
    </ol>
  );
}

function Project({ project, locked, asking, onAsk, onCancel, onStart }) {
  const { state, name, behind, commits, error, log } = project;
  const busy = isBusy(project);
  const ok = state === 'ok' && !behind && !error;
  // Le bouton cliqué disparaît : le focus reste sur la carte au lieu de repartir en haut de la page.
  const keepFocus = (action) => (e) => {
    e.currentTarget.closest('section').focus();
    action();
  };

  return (
    <section className="update-project" aria-label={name} tabIndex={-1}>
      <h3>{name}</h3>
      <p role="status" className={state === 'failed' ? 'status-down' : ok ? 'update-ok' : ''}>
        {summaryOf(project)}
      </p>
      <p>{project.dir}</p>
      {error && !busy && <p className="status-down">Vérification impossible : {error}</p>}

      {(busy || state === 'failed') && <Steps state={state} step={project.step} />}
      {!busy && commits.length > 0 && <Commits commits={commits} />}
      {/* key : le journal s'ouvre de lui-même au moment de l'échec. */}
      {log && (
        <details key={state} open={state === 'failed'}>
          <summary>Journal</summary>
          <pre tabIndex={0}>{log}</pre>
        </details>
      )}

      {asking && !busy ? (
        <>
          <p className="update-warning">
            {project.self
              ? 'Cette page sera coupée pendant le redémarrage, puis se reconnectera seule.'
              : `${name} sera coupé pendant le redémarrage.`}
          </p>
          <div className="app-actions">
            <button type="button" className="btn btn-primary" autoFocus disabled={locked} onClick={keepFocus(onStart)}>
              Confirmer
            </button>
            <button type="button" className="btn" onClick={keepFocus(onCancel)}>
              Annuler
            </button>
          </div>
        </>
      ) : (
        !busy &&
        (state === 'failed' || behind > 0) && (
          <div className="app-actions">
            {state === 'failed' ? (
              <button type="button" className="btn" disabled={locked} onClick={keepFocus(onStart)}>
                Réessayer
              </button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={locked} onClick={onAsk}>
                Mettre à jour
              </button>
            )}
          </div>
        )
      )}
    </section>
  );
}

export function UpdatesDrawer({ updates, openerRef, onClose }) {
  const [asking, setAsking] = useState(null); // projet dont on attend la confirmation
  const [sending, setSending] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useRef(true);
  const { projects, load } = updates;
  const locked = sending || projects.some(isBusy);
  const checks = projects.map((p) => p.checkedAt).filter(Boolean);

  useEffect(() => {
    mounted.current = true;
    return () => (mounted.current = false);
  }, []);

  // La recherche est finie quand le script a revérifié chaque projet.
  const search = async () => {
    const before = new Map(projects.map((p) => [p.id, p.checkedAt]));
    setError(null);
    setSearching(true);
    try {
      await api('/api/updates', { method: 'POST', body: {} });
      for (const end = Date.now() + SEARCH_TIMEOUT_MS; ; ) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (!mounted.current) return;
        const data = await load();
        if (data?.projects.length && data.projects.every((p) => p.checkedAt !== before.get(p.id))) break;
        if (Date.now() > end) throw new Error('Le script n’a pas répondu à la recherche. S’il vient d’être mis à jour, relance-le sur le serveur.');
      }
    } catch (err) {
      setError(err.message);
    }
    setSearching(false);
  };

  const start = async (id) => {
    setAsking(null);
    setError(null);
    setSending(true);
    try {
      await api(`/api/updates/${id}`, { method: 'POST', body: {} });
    } catch (err) {
      setError(err.message);
    }
    // Même après un échec : la demande est peut-être partie, ou un autre onglet l'a devancée.
    await load();
    setSending(false);
  };

  const onEscape = () => {
    if (!asking) return onClose();
    document.activeElement.closest('.update-project')?.focus();
    setAsking(null);
  };

  let problem = null;
  if (updates.denied) problem = 'Session expirée : ferme ce panneau, puis reconnecte-toi avec le crayon.';
  else if (updates.failingSince !== null && !isRestarting(updates)) problem = 'Le serveur ne répond pas, nouvel essai automatique.';
  else if (!updates.available) problem = 'Le script de mise à jour ne répond plus sur le serveur.';
  else if (error) problem = error;

  return (
    <Drawer title="Mises à jour" openerRef={openerRef} onClose={onClose} onEscape={onEscape}>
      <div className="drawer-body">
        {problem && (
          <div className="error" role="alert">
            {problem}
          </div>
        )}
        {updates.available && (
          <div className="updates-search">
            <span role="status">
              {searching ? 'Recherche en cours…' : checks.length > 0 && `Vérifié à ${new Date(Math.min(...checks)).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`}
            </span>
            <button type="button" className="btn" disabled={searching || locked} onClick={search}>
              Rechercher
            </button>
          </div>
        )}
        {projects.map((p) => (
          <Project
            key={p.id}
            project={p}
            locked={locked}
            asking={asking === p.id}
            onAsk={() => setAsking(p.id)}
            onCancel={() => setAsking(null)}
            onStart={() => start(p.id)}
          />
        ))}
        <p className="note">
          Projets déclarés dans un fichier sur le serveur. Cette page peut seulement demander leur mise à jour, jamais envoyer une commande.
        </p>
      </div>
    </Drawer>
  );
}
