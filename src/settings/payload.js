// Conversions entre la config, le formulaire et ce qui est envoyé au serveur (sans JSX, donc testable avec node).
import { DISCORD_CALLBACK_PATH } from '../api.js';

// crypto.randomUUID n'existe pas en HTTP hors localhost (ex. http://192.168.1.10) : simple compteur.
let lastKey = 0;
const newKey = () => ++lastKey;

const APP_FIELDS = ['name', 'url', 'category', 'description', 'checkUrl'];
const FLAGS = ['secret', 'featured'];

export const newApp = (a) => ({
  key: newKey(),
  ...Object.fromEntries(APP_FIELDS.map((f) => [f, typeof a[f] === 'string' ? a[f] : ''])),
  ...Object.fromEntries(FLAGS.map((f) => [f, Boolean(a[f])])),
});

// newUrl : adresse en cours de saisie dans « Ajouter ». json : texte modifié mais pas encore appliqué.
// deleted : { app, index } de la dernière app supprimée, gardée ici pour pouvoir annuler après un changement d'onglet.
export function initialForm(config) {
  return {
    title: config?.title ?? '',
    layout: config?.layout ?? 'panels',
    accent: config?.accent ?? 'indigo',
    favicon: { preview: config?.favicon ?? null, change: undefined },
    apps: (config?.apps ?? []).map(newApp),
    newUrl: '',
    json: undefined,
    deleted: undefined,
    auth: {
      mode: config?.auth?.mode ?? 'none',
      password: '',
      password2: '',
      clientId: config?.auth?.clientId ?? '',
      clientSecret: '',
    },
  };
}

const withoutKey = ({ key, ...app }) => app;

// L'adresse collée sans cliquer sur « Ajouter » compte aussi : l'oublier serait une perte silencieuse.
const allApps = (form) => (form.newUrl.trim() ? [...form.apps, newApp({ url: form.newUrl.trim() })] : form.apps);

export function isDirty(form, config) {
  const content = (f) => JSON.stringify({ ...f, apps: f.apps.map(withoutKey) });
  return content(form) !== content(initialForm(config));
}

// Même repli que le serveur (nameFromHost) ; le vrai nom est lu sur le site à l'enregistrement.
function guessName(url) {
  try {
    const { hostname, host } = new URL(url);
    if (/^[\d.]+$/.test(hostname) || hostname.startsWith('[')) return host;
    const label = hostname.replace(/^www\./, '').split('.')[0];
    return label.charAt(0).toUpperCase() + label.slice(1);
  } catch {
    return url;
  }
}

// Apps du brouillon prêtes à afficher. config : celle du serveur, qui ne donne l'icône que des apps enregistrées.
export function listedApps(apps, config) {
  const saved = new Set(config?.apps.map((a) => a.url));
  return apps.map((a) => {
    const typed = a.url.trim();
    const url = !typed || /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
    return {
      ...a,
      url,
      name: a.name.trim() || guessName(url) || 'Sans nom',
      category: a.category.trim(),
      favicon: saved.has(url) ? `/api/favicon?url=${encodeURIComponent(url)}` : undefined,
    };
  });
}

// La page telle qu'elle sera une fois le brouillon enregistré.
export function previewConfig(form, config) {
  const seen = new Set(['']);
  return {
    ...config,
    title: form.title.trim() || 'Mes apps',
    layout: form.layout,
    accent: form.accent,
    favicon: form.favicon.preview,
    apps: listedApps(allApps(form), config).filter((a) => !seen.has(a.url) && seen.add(a.url)),
  };
}

// current : bloc auth de la config existante (absent au premier lancement).
export function validateForm(form, current) {
  if (form.json !== undefined) return 'Applique ou annule d’abord tes changements en JSON, dans la liste des apps.';
  const incomplete = form.apps.find((a) => !a.url.trim());
  if (incomplete) return `L’app « ${incomplete.name.trim() || 'sans nom'} » n’a pas d’adresse. Complète-la ou supprime l’app.`;
  const { auth } = form;
  if (auth.mode === 'password') {
    const keeping = current?.mode === 'password' && !auth.password;
    if (!keeping && auth.password.length < 8) return 'Le mot de passe doit faire au moins 8 caractères.';
    if (!keeping && auth.password !== auth.password2) return 'Les deux mots de passe ne correspondent pas.';
  }
  if (auth.mode === 'discord') {
    if (!auth.clientId.trim()) return 'Renseigne le Client ID Discord.';
    const keeping = current?.mode === 'discord' && current.clientId === auth.clientId.trim();
    if (!keeping && !auth.clientSecret.trim()) return 'Renseigne le Client secret Discord.';
  }
  return null;
}

export function toPayload(form) {
  const { auth } = form;
  return {
    title: form.title,
    layout: form.layout,
    accent: form.accent,
    ...(form.favicon.change !== undefined && { favicon: form.favicon.change }),
    apps: allApps(form).map(withoutKey),
    auth: {
      mode: auth.mode,
      ...(auth.mode === 'password' && { password: auth.password }),
      ...(auth.mode === 'discord' && {
        clientId: auth.clientId.trim(),
        clientSecret: auth.clientSecret.trim(),
        redirectUri: window.location.origin + DISCORD_CALLBACK_PATH,
      }),
    },
  };
}

// Liste d'apps en JSON : seuls les champs remplis sont écrits.
export const appsToJson = (apps) =>
  JSON.stringify(
    apps.map((a) =>
      Object.fromEntries(
        APP_FIELDS.filter((f) => a[f]?.trim())
          .map((f) => [f, a[f].trim()])
          .concat(FLAGS.filter((f) => a[f]).map((f) => [f, true])),
      ),
    ),
    null,
    2,
  );

// Accepte un tableau d'objets { name, url, category, description, checkUrl } ou de simples URLs.
export function appsFromJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`JSON invalide : ${err.message}`);
  }
  if (!Array.isArray(data)) throw new Error('Le JSON doit être une liste : [ { "url": "…" }, … ]');
  return data.map((item, i) => {
    const a = typeof item === 'string' ? { url: item } : item;
    if (!a || typeof a !== 'object' || typeof a.url !== 'string' || !a.url.trim()) throw new Error(`Élément n°${i + 1} : "url" manquante`);
    return newApp(a);
  });
}

// L'app à la position `from` prend la place de celle à `to`, et sa catégorie si `category` est vrai.
export function placeApp(apps, from, to, category) {
  const next = [...apps];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, category ? { ...moved, category: apps[to].category || '' } : moved);
  return next;
}

// Envoi qui place une app à l'endroit d'une autre ; null si rien à faire.
export function movePayload({ title, layout, accent, apps }, fromUrl, toUrl) {
  const from = apps.findIndex((a) => a.url === fromUrl);
  const to = apps.findIndex((a) => a.url === toUrl);
  if (from < 0 || to < 0 || from === to) return null;
  // La catégorie ne suit que là où les deux apps sont affichées par catégorie : ni Tableau de bord, ni la zone des favorites.
  const byCategory = layout === 'panels' ? !apps[from].featured && !apps[to].featured : layout !== 'dashboard';
  return { title, layout, accent, apps: placeApp(apps, from, to, byCategory) };
}
