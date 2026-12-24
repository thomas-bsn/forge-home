import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { dragPropsFor } from './apps.jsx';
import { Icon } from './icons.jsx';
import Palette, { useSearchShortcut } from './Palette.jsx';
import { lastCheckOf } from './status.js';
import Panels from './layouts/Panels.jsx';
import Launcher from './layouts/Launcher.jsx';
import Dashboard from './layouts/Dashboard.jsx';
import Minimal from './layouts/Minimal.jsx';
import Setup from './settings/Setup.jsx';
import Editor from './settings/Editor.jsx';
import Login from './settings/Login.jsx';
import { initialForm, movePayload, previewConfig } from './settings/payload.js';
import UpdateNotice from './UpdateNotice.jsx';

const REFRESH_MS = 30_000;
const LAYOUT_COMPONENTS = { panels: Panels, launcher: Launcher, dashboard: Dashboard, minimal: Minimal };

const LOGIN_NOTICES = {
  refused: 'Ce compte Discord n’est pas le propriétaire de cette page.',
  error: 'La connexion Discord a échoué. Vérifie le Client ID, le Client Secret et l’adresse de redirection déclarée sur Discord.',
};

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('theme', theme);
    } catch {}
  }, [theme]);

  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))];
}

// Titre de l'onglet, favicon et couleur d'accent choisis dans la configuration (ou le brouillon en cours).
function useSiteHead({ configured, title, accent, favicon } = {}) {
  useLayoutEffect(() => {
    document.documentElement.dataset.accent = accent ?? 'indigo';
    document.title = configured ? title : 'Bienvenue';
    const link = document.querySelector('link[rel="icon"]');
    if (link) {
      link.href = favicon || '/favicon.svg';
      link.removeAttribute('type');
    }
  }, [configured, title, accent, favicon]);
}

// Résultat d'un retour de connexion Discord (?login=ok|refused|error), lu une seule fois.
function takeLoginResult() {
  const params = new URLSearchParams(window.location.search);
  const result = params.get('login');
  if (result) window.history.replaceState(null, '', window.location.pathname);
  return result;
}

function useAppStatuses(enabled) {
  const [statuses, setStatuses] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      setStatuses(await (force ? api('/api/apps/refresh', { method: 'POST' }) : api('/api/apps')));
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    load();
    const id = setInterval(() => load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [enabled, load]);

  return { statuses, error, loading, load };
}

export default function App() {
  const [theme, toggleTheme] = useTheme();
  const [config, setConfig] = useState(null);
  const [configError, setConfigError] = useState(null);
  const [draft, setDraft] = useState(null); // formulaire de l'éditeur, null quand il est fermé
  const [loggingIn, setLoggingIn] = useState(false);
  const editButtonRef = useRef(null);
  const [notice, setNotice] = useState(null);
  const configured = Boolean(config?.configured);
  const [searching, setSearching] = useState(false);
  const openSearch = useCallback(() => setSearching(true), []);
  const { statuses, error, loading, load } = useAppStatuses(configured);

  // Pendant l'édition, la page montre le brouillon.
  const page = draft ? previewConfig(draft, config) : config;

  useSiteHead(page ?? undefined);
  useSearchShortcut(configured, openSearch);

  useEffect(() => {
    const loginResult = takeLoginResult();
    api('/api/config')
      .then((cfg) => {
        setConfig(cfg);
        if (loginResult === 'ok' && cfg.canEdit) setDraft(initialForm(cfg));
        else if (LOGIN_NOTICES[loginResult]) setNotice(LOGIN_NOTICES[loginResult]);
      })
      .catch((err) => setConfigError(err.message));
  }, []);

  // Après le choix de Discord, il faut se connecter une première fois pour devenir propriétaire.
  const applyConfig = (cfg) => {
    if (cfg.auth.mode === 'discord' && !cfg.canEdit) {
      window.location.href = '/api/auth/discord';
      return;
    }
    setConfig(cfg);
    setDraft(null);
    load();
  };

  const openEditor = async () => {
    if (draft) return;
    // On revérifie la session : elle a pu expirer depuis le chargement de la page.
    const cfg = await api('/api/config').catch(() => config);
    setConfig(cfg);
    if (cfg.canEdit) setDraft((current) => current ?? initialForm(cfg)); // double clic : garder le brouillon commencé
    else setLoggingIn(true);
  };

  const logout = async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    setDraft(null);
    setConfig(await api('/api/config'));
  };

  // Admin : glisser une app sur une autre la place à cet endroit.
  const moveApp = async (fromUrl, toUrl) => {
    const body = movePayload(config, fromUrl, toUrl);
    if (!body) return;
    const previous = config;
    setConfig({ ...config, apps: body.apps });
    try {
      setConfig(await api('/api/config', { method: 'PUT', body }));
    } catch (err) {
      setConfig(previous);
      setNotice(`Déplacement impossible : ${err.message}`);
    }
  };

  const themeButton = (
    <button onClick={toggleTheme} aria-label="Changer de thème" title="Changer de thème">
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );

  if (configError) {
    return (
      <div className="page">
        <div className="error">Erreur : {configError}</div>
      </div>
    );
  }
  if (!config) return <div className="page" />;
  if (!configured) return <Setup onDone={applyConfig} actions={<div className="actions">{themeButton}</div>} />;

  // Statut connu des apps, fusionné avec la config pour qu'une modification s'affiche tout de suite.
  const byUrl = new Map((statuses ?? []).map((s) => [s.url, s]));
  const apps = page.apps.map((a) => ({
    favicon: `/api/favicon?url=${encodeURIComponent(a.url)}`,
    ...byUrl.get(a.url),
    ...a,
  }));
  const lastCheck = lastCheckOf(apps);
  const upCount = apps.filter((a) => a.status === 'up').length;
  const summary = statuses
    ? `${upCount}/${apps.length} en ligne${lastCheck ? ` · vérifié à ${lastCheck.toLocaleTimeString('fr-FR')}` : ''}`
    : 'Vérification…';

  const actions = (
    <div className="actions">
      {/* Panneaux et Lanceur ont déjà leur grand champ de recherche. */}
      {(page.layout === 'dashboard' || page.layout === 'minimal') && (
        <button onClick={openSearch} aria-label="Rechercher" title="Rechercher">
          <Icon name="search" />
        </button>
      )}
      <button onClick={() => load(true)} disabled={loading} aria-label="Rafraîchir" title="Rafraîchir">
        <span className={loading ? 'spin' : ''}>
          <Icon name="refresh" />
        </span>
      </button>
      {themeButton}
      <button ref={editButtonRef} onClick={openEditor} aria-expanded={Boolean(draft)} aria-label="Modifier la page" title="Modifier la page">
        <Icon name="edit" />
      </button>
    </div>
  );

  const Layout = LAYOUT_COMPONENTS[page.layout] ?? Panels;

  return (
    <div className={`page page-${page.layout}`}>
      <UpdateNotice canEdit={config.canEdit} />
      {notice && (
        <div className="error notice">
          <span>{notice}</span>
          <button type="button" className="icon-btn" onClick={() => setNotice(null)} aria-label="Fermer">
            <Icon name="close" />
          </button>
        </div>
      )}
      {error && <div className="error">Erreur : {error}</div>}

      {apps.length === 0 ? (
        <>
          <header className="header">
            <h1>{page.title}</h1>
            {actions}
          </header>
          <div className="empty-state">
            <p>Aucune app pour l’instant.</p>
            {!draft && (
              <button className="btn btn-primary" onClick={openEditor}>
                <Icon name="edit" /> Ajouter des apps
              </button>
            )}
          </div>
        </>
      ) : (
        <Layout
          title={page.title}
          apps={apps}
          summary={summary}
          lastCheck={lastCheck}
          actions={actions}
          onSearch={openSearch}
          // Un déplacement s'enregistre tout de suite : pas pendant l'édition, qui l'écraserait.
          dragProps={config.canEdit && !draft ? dragPropsFor(moveApp) : () => ({})}
        />
      )}

      {searching && <Palette apps={apps} onClose={() => setSearching(false)} />}

      {draft && (
        <Editor config={config} form={draft} setForm={setDraft} openerRef={editButtonRef} onSaved={applyConfig} onLogout={logout} onClose={() => setDraft(null)} />
      )}
      {loggingIn && (
        <Login
          auth={config.auth}
          onClose={() => setLoggingIn(false)}
          onSuccess={async () => {
            const cfg = await api('/api/config');
            setConfig(cfg);
            setLoggingIn(false);
            setDraft(initialForm(cfg));
          }}
        />
      )}
    </div>
  );
}
