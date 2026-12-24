import { useEffect, useRef, useState } from 'react';
import { AppIcon, AppText, keyboardIsFree } from './apps.jsx';
import { Icon } from './icons.jsx';
import { searchApps, webSearchUrl } from './search.js';

// « / » ou Cmd/Ctrl+K ouvre la recherche, comme sur GitHub ou Slack.
export function useSearchShortcut(enabled, onOpen) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e) => {
      const commandK = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
      // Jamais par-dessus une fenêtre : Échap fermerait les deux.
      if (commandK ? document.querySelector('.modal-backdrop') : e.key !== '/' || !keyboardIsFree(e)) return;
      e.preventDefault();
      onOpen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, onOpen]);
}

export function SearchButton({ onClick }) {
  return (
    <button type="button" className="search" onClick={onClick} aria-haspopup="dialog" aria-keyshortcuts="/ Meta+K Control+K">
      <Icon name="search" />
      <span>Rechercher une app ou le web</span>
      <kbd aria-hidden="true">/</kbd>
    </button>
  );
}

export default function Palette({ apps, onClose }) {
  const dialogRef = useRef(null);
  const listRef = useRef(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const found = searchApps(apps, query);
  const count = found.length || (query.trim() ? 1 : 0);
  // La liste peut raccourcir sans frappe, par exemple si une app disparaît de la config.
  const active = Math.min(selected, count - 1);

  useEffect(() => {
    if (!dialogRef.current.open) dialogRef.current.showModal();
  }, []);

  useEffect(() => {
    listRef.current.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);

  // close() rend le focus à l'élément qui l'avait. On n'attend pas l'événement « close » : Chrome le retarde
  // quand l'onglet est caché, donc dès qu'une app s'ouvre dans un nouvel onglet.
  const close = () => {
    dialogRef.current.close();
    onClose();
  };

  const onKeyDown = (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && count) {
      e.preventDefault();
      setSelected((active + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      listRef.current.children[active]?.click();
    }
  };

  const option = (index, href) => ({
    id: `result-${index}`,
    role: 'option',
    'aria-selected': index === active,
    className: 'result',
    href,
    target: '_blank',
    rel: 'noopener noreferrer',
    tabIndex: -1,
    onClick: close,
  });

  return (
    <dialog
      ref={dialogRef}
      className="palette"
      aria-label="Rechercher"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <label className="palette-field">
        <Icon name="search" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Rechercher une app ou le web"
          aria-label="Rechercher une app ou le web"
          role="combobox"
          aria-expanded={count > 0}
          aria-controls="results"
          aria-activedescendant={count ? `result-${active}` : undefined}
          autoComplete="off"
          autoFocus
        />
        <kbd aria-hidden="true">Échap</kbd>
      </label>
      <div ref={listRef} id="results" className="results" role="listbox" aria-label="Résultats">
        {found.map((app, i) => (
          <a key={app.url} {...option(i, app.url)}>
            <AppIcon app={app} />
            <AppText app={app} />
          </a>
        ))}
        {!found.length && count > 0 && (
          <a {...option(0, webSearchUrl(query))}>
            <Icon name="search" />
            <span className="app-text">Chercher « {query.trim()} » sur le web</span>
          </a>
        )}
      </div>
    </dialog>
  );
}
