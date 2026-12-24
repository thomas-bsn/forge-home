import { useEffect, useRef } from 'react';
import { Icon } from '../icons.jsx';

// Panneau à droite, sans bloquer la page. openerRef : bouton qui reprend le focus à la fermeture
// (une ref, car changer d'interface pendant l'édition recrée ce bouton).
export default function Drawer({ title, openerRef, onClose, onEscape = onClose, children }) {
  const ref = useRef(null);

  useEffect(() => {
    ref.current.focus();
    return () => openerRef.current?.focus();
  }, [openerRef]);

  useEffect(() => {
    // Échap dans la palette ne concerne qu'elle.
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('dialog[open]') && onEscape();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onEscape]);

  return (
    <aside ref={ref} className="drawer" role="dialog" aria-label={title} tabIndex={-1}>
      <div className="drawer-header">
        <h2>{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer" title="Fermer">
          <Icon name="close" />
        </button>
      </div>
      {children}
    </aside>
  );
}
