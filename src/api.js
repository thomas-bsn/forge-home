export async function api(path, { method = 'GET', body, signal } = {}) {
  const res = await fetch(path, {
    method,
    signal,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

export const LAYOUTS = [
  { id: 'panels', label: 'Panneaux', desc: 'Grande recherche, tes apps favorites en grand et un panneau par catégorie.' },
  { id: 'launcher', label: 'Lanceur', desc: 'Grosses icônes, horloge et recherche, comme l’écran d’un téléphone.' },
  { id: 'dashboard', label: 'Tableau de bord', desc: 'Chiffres clés, alertes et historique des temps de réponse.' },
  { id: 'minimal', label: 'Minimal', desc: 'Style terminal, dense, avec un raccourci clavier par app.' },
];

// Les couleurs elles-mêmes sont dans styles.css (data-accent).
export const ACCENTS = [
  { id: 'indigo', label: 'Indigo' },
  { id: 'blue', label: 'Bleu' },
  { id: 'rose', label: 'Rose' },
  { id: 'green', label: 'Vert' },
];

export const DISCORD_CALLBACK_PATH = '/api/auth/discord/callback';

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
