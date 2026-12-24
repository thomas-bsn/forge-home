import { useEffect, useRef, useState } from 'react';
import { ACCENTS, DISCORD_CALLBACK_PATH, LAYOUTS, readFileAsDataUrl } from '../api.js';
import { AppIcon, SecretMark, dragPropsFor, groupByCategory } from '../apps.jsx';
import { Icon } from '../icons.jsx';
import { appsFromJson, appsToJson, listedApps, newApp, placeApp } from './payload.js';

// --- Sections ----------------------------------------------------------------

// Sections communes à l'assistant de premier lancement et à l'éditeur. config : absente au premier lancement.
export function SiteSection({ form, setForm, config }) {
  const fileRef = useRef(null);
  const [error, setError] = useState(null);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) return setError('Image trop lourde (512 Ko maximum).');
    setError(null);
    const dataUrl = await readFileAsDataUrl(file);
    setForm((f) => ({ ...f, favicon: { preview: dataUrl, change: dataUrl } }));
  };

  return (
    <div className="form-section">
      <label className="field">
        <span>Titre de la page</span>
        <input
          value={form.title}
          onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          placeholder="Mes apps"
          maxLength={80}
          autoFocus={!config}
        />
        <small>Affiché en haut de la page et dans l’onglet du navigateur.</small>
      </label>

      <div className="field">
        <span id="accent-label">Couleur d’accent</span>
        <div className="accents" role="radiogroup" aria-labelledby="accent-label">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={form.accent === a.id}
              className={`accent-option ${form.accent === a.id ? 'selected' : ''}`}
              onClick={() => setForm((f) => ({ ...f, accent: a.id }))}
            >
              <i data-accent={a.id} />
              {a.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>Favicon (facultatif)</span>
        <div className="favicon-picker">
          <span className="favicon-preview">
            <img src={form.favicon.preview || '/favicon.svg'} alt="" />
          </span>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            {form.favicon.preview ? 'Changer' : 'Choisir une image'}
          </button>
          {form.favicon.preview && (
            <button type="button" className="btn btn-ghost" onClick={() => setForm((f) => ({ ...f, favicon: { preview: null, change: null } }))}>
              Retirer
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/png,image/svg+xml,image/x-icon,image/jpeg,image/webp,image/gif,.ico" hidden onChange={onFile} />
        </div>
        <small>{error || 'L’icône de l’onglet. PNG, SVG ou ICO, carré de préférence. Sans image, l’icône par défaut est utilisée.'}</small>
      </div>
    </div>
  );
}

function Thumb({ id }) {
  const boxes = (n, cls) => Array.from({ length: n }, (_, i) => <i key={i} className={cls} />);
  return (
    <span className={`thumb thumb-${id}`} aria-hidden="true">
      {id === 'panels' && (
        <>
          {boxes(3, 'big')}
          {boxes(3, 'box')}
        </>
      )}
      {id === 'launcher' && (
        <>
          <i className="clock" />
          {boxes(8, 'sq')}
        </>
      )}
      {id === 'dashboard' && (
        <>
          {boxes(3, 'stat')}
          {boxes(4, 'line')}
        </>
      )}
      {id === 'minimal' && boxes(8, 'txt')}
    </span>
  );
}

export function LayoutSection({ form, setForm }) {
  return (
    <div className="form-section">
      <div className="layout-grid" role="radiogroup" aria-label="Interface">
        {LAYOUTS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={form.layout === l.id}
            className={`layout-option ${form.layout === l.id ? 'selected' : ''}`}
            onClick={() => setForm((f) => ({ ...f, layout: l.id }))}
          >
            <Thumb id={l.id} />
            <b>{l.label}</b>
            <small>{l.desc}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

// Le texte modifié vit dans le brouillon (form.json) : il survit au changement d'onglet et bloque l'enregistrement.
function JsonEditor({ form, setForm, onClose }) {
  const [initial] = useState(() => appsToJson(form.apps));
  const [error, setError] = useState(null);

  const done = (apps) => {
    setForm((f) => ({ ...f, json: undefined, apps: apps ?? f.apps }));
    onClose();
  };

  const apply = () => {
    try {
      done(appsFromJson(form.json ?? initial));
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="form-section">
      <textarea
        value={form.json ?? initial}
        onChange={(e) => setForm((f) => ({ ...f, json: e.target.value === initial ? undefined : e.target.value }))}
        spellCheck={false}
        rows={16}
        aria-label="Apps en JSON"
        autoFocus
      />
      <small className="muted">
        Une liste d’objets <code>{'{ "name", "url", "category", "description", "checkUrl", "secret", "featured" }'}</code>, seule <code>url</code> est obligatoire. <code>secret</code> vaut <code>true</code> pour
        cacher l’app aux visiteurs, <code>featured</code> pour la mettre en avant. Une simple liste d’URLs marche aussi. Appliquer remplace toutes les apps.
      </small>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="app-actions">
        <button type="button" className="btn" onClick={() => done()}>
          Annuler
        </button>
        <button type="button" className="btn btn-primary" onClick={apply}>
          Appliquer
        </button>
      </div>
    </div>
  );
}

// Réglages d'une seule app. shown : l'app telle qu'affichée, neighbors : les apps de sa catégorie, dans l'ordre.
function AppDetail({ app, shown, neighbors, categories, update, onMove, onDelete, onBack }) {
  const [advanced] = useState(Boolean(app.checkUrl));
  const index = neighbors.findIndex((a) => a.key === app.key);

  const field = (name, label, props, help) => (
    <label className="field">
      <span>{label}</span>
      <input value={app[name]} onChange={(e) => update({ [name]: e.target.value })} {...props} />
      {help && <small>{help}</small>}
    </label>
  );
  const toggle = (name, label, help) => (
    <label className="toggle">
      <span>
        {label}
        <small>{help}</small>
      </span>
      <input type="checkbox" checked={app[name]} onChange={(e) => update({ [name]: e.target.checked })} />
    </label>
  );
  // aria-disabled plutôt que disabled : le bouton garde le focus une fois l'app en bout de liste.
  const moveButton = (label, target) => (
    <button type="button" className="btn" aria-disabled={!target} onClick={() => target && onMove(target.key)}>
      {label}
    </button>
  );

  return (
    <div className="form-section">
      <div className="app-title">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Retour aux apps" title="Retour aux apps">
          <Icon name="back" />
        </button>
        <h3>{shown.name}</h3>
      </div>
      {field('name', 'Nom', { placeholder: shown.name, maxLength: 80, autoFocus: true }, 'Vide : repris du site à l’enregistrement.')}
      {field('url', 'Adresse', { placeholder: 'https://jellyfin.mondomaine.fr', inputMode: 'url' }, 'Ouverte au clic.')}
      {field('category', 'Catégorie', { placeholder: 'Médias', list: 'categories', maxLength: 40 })}
      <datalist id="categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {field('description', 'Description', { placeholder: 'Films et séries de la maison', maxLength: 140 })}
      <div>
        {toggle('featured', 'Mettre en avant', 'En grand, sous la recherche, dans l’interface Panneaux.')}
        {toggle('secret', 'App secrète', 'Visible seulement quand tu es connecté.')}
      </div>
      <details open={advanced}>
        <summary>Réglages avancés</summary>
        {field(
          'checkUrl',
          'Adresse interne',
          { placeholder: 'http://jellyfin:8096', inputMode: 'url' },
          'Utilisée seulement par le serveur, pour vérifier le statut et récupérer l’icône : par exemple un nom de conteneur sur le même réseau Docker.',
        )}
      </details>
      <div className="app-actions">
        {moveButton('Monter', neighbors[index - 1])}
        {moveButton('Descendre', neighbors[index + 1])}
        <button type="button" className="btn btn-danger" onClick={onDelete}>
          Supprimer
        </button>
      </div>
      <small className="muted" role="status">
        Position {index + 1} sur {neighbors.length}
        {shown.category && ` dans ${shown.category}`}
      </small>
    </div>
  );
}

// appKey : app ouverte dans ses réglages, ou null pour la liste.
export function AppsSection({ form, setForm, config, appKey, onSelect }) {
  const [jsonOpen, setJsonOpen] = useState(form.json !== undefined);
  const { deleted } = form;
  const setDeleted = (value) => setForm((f) => ({ ...f, deleted: value }));
  const listRef = useRef(null);
  const listed = listedApps(form.apps, config);
  const setApps = (fn) => setForm((f) => ({ ...f, apps: fn(f.apps) }));
  const update = (key, change) => setApps((apps) => apps.map((a) => (a.key === key ? { ...a, ...change } : a)));
  // La liste est groupée par catégorie : une app déplacée prend celle de la cible. L'identifiant peut venir
  // d'un glisser-déposer étranger à la liste, il est alors ignoré.
  const move = (from, to) =>
    setApps((apps) => {
      const index = (key) => apps.findIndex((a) => String(a.key) === String(key));
      return index(from) < 0 || index(from) === index(to) ? apps : placeApp(apps, index(from), index(to), true);
    });

  // De retour à la liste, le focus revient sur l'app quittée.
  useEffect(() => {
    if (appKey) return () => listRef.current?.querySelector(`[data-app="${appKey}"]`)?.focus();
  }, [appKey]);

  const add = () => {
    const url = form.newUrl.trim();
    if (!url) return;
    const app = newApp({ url });
    setForm((f) => ({ ...f, newUrl: '', apps: [...f.apps, app] }));
    onSelect(app.key);
  };

  const app = form.apps.find((a) => a.key === appKey);
  if (app) {
    const shown = listed.find((a) => a.key === appKey);
    return (
      <AppDetail
        app={app}
        shown={shown}
        neighbors={listed.filter((a) => a.category === shown.category)}
        categories={[...new Set(listed.map((a) => a.category).filter(Boolean))]}
        update={(change) => update(appKey, change)}
        onMove={(target) => move(appKey, target)}
        onDelete={() => {
          setDeleted({ app, index: form.apps.indexOf(app) });
          setApps((apps) => apps.filter((a) => a.key !== appKey));
          onSelect(null);
        }}
        onBack={() => onSelect(null)}
      />
    );
  }

  if (jsonOpen) return <JsonEditor form={form} setForm={setForm} onClose={() => setJsonOpen(false)} />;

  const dragProps = dragPropsFor(move, 'key');

  return (
    <div className="form-section" ref={listRef}>
      <div className="add-app">
        <input
          value={form.newUrl}
          onChange={(e) => setForm((f) => ({ ...f, newUrl: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !form.newUrl.trim()) return;
            e.preventDefault();
            add();
          }}
          placeholder="Coller l’adresse d’une app"
          aria-label="Adresse de la nouvelle app"
          inputMode="url"
        />
        <button type="button" className="btn" onClick={add}>
          Ajouter
        </button>
      </div>

      {deleted && (
        <div className="undo">
          <span role="status">{listedApps([deleted.app], config)[0].name} supprimée</span>
          <button
            type="button"
            className="btn"
            autoFocus
            onClick={() => {
              setApps((apps) => [...apps.slice(0, deleted.index), deleted.app, ...apps.slice(deleted.index)]);
              setDeleted(undefined);
            }}
          >
            Annuler
          </button>
        </div>
      )}

      {listed.length === 0 ? (
        <p className="empty">Aucune app pour l’instant. Colle l’adresse de la première ci-dessus.</p>
      ) : (
        <small className="muted">Étoile : app mise en avant. Glisse une app pour la déplacer, clique dessus pour la régler.</small>
      )}

      {groupByCategory(listed).map((group) => (
        <section key={group.name || '_'} className="app-group">
          {group.name && <h3>{group.name}</h3>}
          {group.apps.map((a) => (
            <div key={a.key} className="app-row" {...dragProps(a)}>
              <Icon name="grip" />
              <button type="button" className="app-open" data-app={a.key} onClick={() => onSelect(a.key)}>
                <AppIcon key={a.url} app={a} />
                <span className="app-text">
                  <span className="app-name">
                    {a.name}
                    {a.secret && <SecretMark />}
                  </span>
                  <span className="app-url">{a.url.replace(/^https?:\/\//, '') || 'Adresse manquante'}</span>
                </span>
              </button>
              <button
                type="button"
                className="icon-btn star"
                aria-pressed={a.featured}
                aria-label={`Mettre ${a.name} en avant`}
                title="Mettre en avant"
                onClick={() => update(a.key, { featured: !a.featured })}
              >
                <Icon name="star" />
              </button>
            </div>
          ))}
        </section>
      ))}

      <div className="app-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setDeleted(undefined);
            setJsonOpen(true);
          }}
        >
          Modifier en JSON
        </button>
      </div>
    </div>
  );
}

const AUTH_MODES = [
  { id: 'none', label: 'Aucune', desc: 'Tout le monde peut modifier la page. Convient si elle n’est accessible que chez toi.' },
  { id: 'password', label: 'Mot de passe', desc: 'Le crayon demande un mot de passe avant toute modification.' },
  { id: 'discord', label: 'Discord', desc: 'Connexion avec ton compte Discord : seul le propriétaire peut modifier.' },
];

export function AuthSection({ form, setForm, config }) {
  const { auth } = form;
  const current = config?.auth;
  const set = (field, value) => setForm((f) => ({ ...f, auth: { ...f.auth, [field]: value } }));
  const callbackUrl = window.location.origin + DISCORD_CALLBACK_PATH;
  const keepsPassword = current?.mode === 'password';
  const keepsDiscord = current?.mode === 'discord' && current.clientId === auth.clientId.trim();

  return (
    <div className="form-section">
      <p className="muted">
        Qui peut modifier la page avec le crayon <Icon name="edit" /> ? Tout le monde peut toujours la consulter.
      </p>
      <div className="auth-options" role="radiogroup" aria-label="Protection">
        {AUTH_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={auth.mode === m.id}
            className={`auth-option ${auth.mode === m.id ? 'selected' : ''}`}
            onClick={() => set('mode', m.id)}
          >
            <b>{m.label}</b>
            <small>{m.desc}</small>
          </button>
        ))}
      </div>

      {auth.mode === 'password' && (
        <div className="auth-details">
          <label className="field">
            <span>{keepsPassword ? 'Nouveau mot de passe' : 'Mot de passe'}</span>
            <input
              type="password"
              value={auth.password}
              onChange={(e) => set('password', e.target.value)}
              autoComplete="new-password"
              placeholder={keepsPassword ? 'Laisser vide pour garder l’actuel' : '8 caractères minimum'}
            />
          </label>
          <label className="field">
            <span>Confirmation</span>
            <input type="password" value={auth.password2} onChange={(e) => set('password2', e.target.value)} autoComplete="new-password" />
          </label>
        </div>
      )}

      {auth.mode === 'discord' && (
        <div className="auth-details">
          {current?.mode === 'discord' && current.ownerName && (
            <p className="note">
              Propriétaire actuel : <b>{current.ownerName}</b>
            </p>
          )}
          <ol className="steps-help">
            <li>
              Va sur{' '}
              <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">
                discord.com/developers/applications
              </a>{' '}
              et clique sur <b>New Application</b> (le nom n’a pas d’importance).
            </li>
            <li>
              Dans l’onglet <b>OAuth2</b>, section <b>Redirects</b>, ajoute exactement cette adresse :
              <input className="copy" readOnly value={callbackUrl} onFocus={(e) => e.target.select()} />
              Ouvre toujours ta homepage avec cette même adresse : Discord refuse les autres.
            </li>
            <li>
              Toujours dans <b>OAuth2</b>, copie le <b>Client ID</b> et le <b>Client Secret</b> ici.
            </li>
          </ol>
          <label className="field">
            <span>Client ID</span>
            <input value={auth.clientId} onChange={(e) => set('clientId', e.target.value)} inputMode="numeric" placeholder="123456789012345678" />
          </label>
          <label className="field">
            <span>Client Secret</span>
            <input
              type="password"
              value={auth.clientSecret}
              onChange={(e) => set('clientSecret', e.target.value)}
              autoComplete="off"
              placeholder={keepsDiscord ? 'Laisser vide pour garder l’actuel' : ''}
            />
          </label>
          {!keepsDiscord && (
            <p className="note">
              En validant, tu seras redirigé vers Discord. <b>Le premier compte qui se connecte devient le propriétaire</b> de la page.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
