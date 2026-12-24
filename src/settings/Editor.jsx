import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Drawer from './Drawer.jsx';
import { AppsSection, AuthSection, LayoutSection, SiteSection } from './form.jsx';
import { isDirty, toPayload, validateForm } from './payload.js';

const TABS = [
  { id: 'apps', label: 'Apps' },
  { id: 'look', label: 'Apparence' },
  { id: 'access', label: 'Accès' },
];

// Le brouillon (form) vit dans App, qui l'affiche en direct derrière le tiroir.
export default function Editor({ config, form, setForm, openerRef, onSaved, onLogout, onClose }) {
  const [tab, setTab] = useState('apps');
  const [appKey, setAppKey] = useState(null); // app dont on modifie les réglages
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(null); // { leave, from } : confirmation avant d'abandonner le brouillon
  const stayRef = useRef(null);
  const dirty = isDirty(form, config);
  const guarded = dirty && !saving;

  // Fermer ou recharger l'onglet : le navigateur demande confirmation.
  useEffect(() => {
    if (!guarded) return;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [guarded]);

  useEffect(() => {
    if (!asking) return;
    stayRef.current.focus();
    return () => asking.from.focus();
  }, [asking]);

  // L'erreur affichée ne vaut que pour le brouillon refusé.
  useEffect(() => setError(null), [form]);

  const leaveWith = (leave) => {
    if (saving || asking) return;
    if (dirty) setAsking({ leave, from: document.activeElement });
    else leave();
  };
  const close = () => leaveWith(onClose);

  const onEscape = () => {
    if (asking) setAsking(null);
    else if (tab === 'apps' && appKey) setAppKey(null);
    else close();
  };

  const openTab = (id) => {
    setTab(id);
    setAppKey(null);
  };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    const invalid = validateForm(form, config.auth);
    if (invalid) return setError(invalid);
    setError(null);
    setSaving(true);
    try {
      onSaved(await api('/api/config', { method: 'PUT', body: toPayload(form) }));
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const section = { form, setForm, config };

  return (
    <Drawer title="Modifier la page" openerRef={openerRef} onClose={close} onEscape={onEscape}>
      <form onSubmit={save}>
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => openTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Pendant l'envoi, une saisie serait perdue. */}
        <div className="drawer-body" role="tabpanel" aria-label={TABS.find((t) => t.id === tab).label} inert={saving}>
          {tab === 'apps' && <AppsSection {...section} appKey={appKey} onSelect={setAppKey} />}
          {tab === 'look' && (
            <>
              <SiteSection {...section} />
              <div className="field">
                <span>Interface</span>
                <LayoutSection {...section} />
              </div>
            </>
          )}
          {tab === 'access' && (
            <>
              <AuthSection {...section} />
              {config.auth.mode !== 'none' && (
                <button type="button" className="btn" onClick={() => leaveWith(onLogout)}>
                  Se déconnecter
                </button>
              )}
            </>
          )}
        </div>

        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}

        {/* Les deux pieds restent montés pour rendre le focus au bouton d'où vient la demande. */}
        <div className="drawer-footer" hidden={!asking}>
          <span role="alert">{asking && 'Abandonner les modifications ?'}</span>
          <button ref={stayRef} type="button" className="btn" onClick={() => setAsking(null)}>
            Continuer
          </button>
          <button type="button" className="btn btn-danger" onClick={() => asking.leave()}>
            Abandonner
          </button>
        </div>
        <div className="drawer-footer" hidden={asking}>
          <span role="status">{dirty ? 'Modifications non enregistrées' : 'Tout est enregistré'}</span>
          <button type="button" className="btn" onClick={close}>
            Fermer
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}
