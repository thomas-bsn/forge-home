import { useState } from 'react';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { AppsSection, AuthSection, LayoutSection, SiteSection } from './form.jsx';
import { initialForm, toPayload, validateForm } from './payload.js';

const STEPS = [
  { label: 'Page', Section: SiteSection, intro: 'Donne un nom à ta page et, si tu veux, une couleur et une icône pour l’onglet.' },
  { label: 'Interface', Section: LayoutSection, intro: 'Choisis l’apparence de la page. Tu pourras en changer quand tu veux.' },
  { label: 'Apps', Section: AppsSection, intro: 'Ajoute les apps à afficher. Leur statut sera vérifié toutes les 30 secondes.' },
  { label: 'Protection', Section: AuthSection, intro: 'Dernière étape : protège la modification de la page.' },
];

export default function Setup({ onDone, actions }) {
  const [form, setForm] = useState(() => initialForm(null));
  const [step, setStep] = useState(0);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [appKey, setAppKey] = useState(null);
  const { label, intro, Section } = STEPS[step];
  const last = step === STEPS.length - 1;

  const next = async (e) => {
    e.preventDefault();
    setError(null);
    if (!last) return setStep(step + 1);
    const invalid = validateForm(form, null);
    if (invalid) return setError(invalid);
    setSaving(true);
    try {
      onDone(await api('/api/setup', { method: 'POST', body: toPayload(form) }));
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="page setup">
      <header className="header">
        <div>
          <h1>Bienvenue 👋</h1>
          <p className="summary">
            Configurons ta page en {STEPS.length} étapes. Tout reste modifiable plus tard avec le crayon <Icon name="edit" />.
          </p>
        </div>
        {actions}
      </header>

      <ol className="stepper">
        {STEPS.map((s, i) => (
          <li key={s.label} className={i === step ? 'current' : i < step ? 'done' : ''}>
            <button type="button" onClick={() => i < step && setStep(i)} disabled={i > step}>
              <span className="step-num">{i < step ? '✓' : i + 1}</span>
              {s.label}
            </button>
          </li>
        ))}
      </ol>

      <form className="panel" onSubmit={next}>
        <h2>{label}</h2>
        <p className="muted">{intro}</p>
        <Section form={form} setForm={setForm} appKey={appKey} onSelect={setAppKey} />

        {error && <div className="error">{error}</div>}

        <div className="panel-footer">
          {step > 0 && (
            <button type="button" className="btn btn-ghost" onClick={() => setStep(step - 1)}>
              ← Retour
            </button>
          )}
          <span className="spacer" />
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {last ? (saving ? 'Enregistrement…' : 'Terminer') : 'Suivant →'}
          </button>
        </div>
      </form>
    </div>
  );
}
