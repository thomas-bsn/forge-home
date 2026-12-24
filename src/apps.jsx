import { useState } from 'react';
import { Icon } from './icons.jsx';
import { STATUS_LABEL, statusOf, statusText } from './status.js';

// Regroupe les apps par catégorie, dans l'ordre d'apparition. Les apps sans catégorie vont à la fin.
export function groupByCategory(apps) {
  const groups = new Map();
  for (const app of apps) {
    const key = app.category || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(app);
  }
  const named = [...groups].filter(([k]) => k);
  const fallback = groups.get('');
  const result = named.map(([name, list]) => ({ name, apps: list }));
  if (fallback) result.push({ name: named.length ? 'Autres' : '', apps: fallback });
  return result;
}

function colorFor(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 48%)`;
}

export function AppIcon({ app, className = '' }) {
  const [failed, setFailed] = useState(false);
  if (failed || !app.favicon) {
    return (
      <span className={`app-icon app-icon-fallback ${className}`} style={{ background: colorFor(app.name) }}>
        {app.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return <img className={`app-icon ${className}`} src={app.favicon} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

export function Dot({ status, className = '' }) {
  return <span className={`dot dot-${status} ${className}`} aria-label={STATUS_LABEL[status]} title={STATUS_LABEL[status]} />;
}

// Marque discrète des apps secrètes : le propriétaire sait qu'elles sont cachées aux visiteurs.
export function SecretMark() {
  return (
    <span className="secret-mark" role="img" aria-label="App secrète" title="App secrète : visible seulement quand on est connecté">
      <Icon name="lock" />
    </span>
  );
}

// Nom de l'app et, dessous, sa description ou son problème.
export function AppText({ app }) {
  const text = statusText(app);
  return (
    <span className="app-text">
      <span className="app-name">
        {app.name}
        {app.secret && <SecretMark />}
      </span>
      {text && <span className={`app-status status-${statusOf(app)}`}>{text}</span>}
    </span>
  );
}

// Glisser-déposer natif : l'app attrapée prend la place de celle sur laquelle on la lâche. id : champ qui l'identifie.
export function dragPropsFor(onMove, id = 'url') {
  return (app) => ({
    draggable: true,
    onDragStart: (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', app[id]);
    },
    onDragOver: (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      e.currentTarget.classList.add('drag-over');
    },
    onDragLeave: (e) => e.currentTarget.classList.remove('drag-over'),
    onDrop: (e) => {
      e.preventDefault();
      e.currentTarget.classList.remove('drag-over');
      onMove(e.dataTransfer.getData('text/plain'), app[id]);
    },
  });
}

// Un raccourci clavier n'est jamais actif pendant la saisie, l'édition ou quand une fenêtre est ouverte.
export function keyboardIsFree(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const el = document.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return false;
  return !document.querySelector('.modal-backdrop, .drawer, dialog[open]');
}
