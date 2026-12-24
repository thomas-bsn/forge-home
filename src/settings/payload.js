// Conversions entre la config, le formulaire et ce qui est envoyé au serveur (sans JSX, donc testable avec node).
import { DISCORD_CALLBACK_PATH } from '../api.js';

// crypto.randomUUID n'existe pas en HTTP hors localhost (ex. http://192.168.1.10) : simple compteur.
let lastKey = 0;
export const newKey = () => ++lastKey;

export function initialForm(config) {
  return {
    title: config?.title ?? '',
    layout: config?.layout ?? 'panels',
    accent: config?.accent ?? 'indigo',
    favicon: { preview: config?.favicon ?? null, change: undefined },
    apps: (config?.apps ?? []).map((a) => ({ ...a, description: a.description ?? '', checkUrl: a.checkUrl ?? '', secret: Boolean(a.secret), featured: Boolean(a.featured), key: newKey() })),
    auth: {
      mode: config?.auth?.mode ?? 'none',
      password: '',
      password2: '',
      clientId: config?.auth?.clientId ?? '',
      clientSecret: '',
    },
  };
}

export function toPayload(form) {
  const { auth } = form;
  return {
    title: form.title,
    layout: form.layout,
    accent: form.accent,
    ...(form.favicon.change !== undefined && { favicon: form.favicon.change }),
    apps: form.apps.map(({ key, ...app }) => app),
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

const APP_FIELDS = ['name', 'url', 'category', 'description', 'checkUrl'];
const FLAGS = ['secret', 'featured'];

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
    return { key: newKey(), ...Object.fromEntries(APP_FIELDS.map((f) => [f, typeof a[f] === 'string' ? a[f] : ''])), secret: Boolean(a.secret), featured: Boolean(a.featured) };
  });
}

// Envoi qui place une app à l'endroit d'une autre (et dans sa catégorie si les apps sont groupées) ; null si rien à faire.
export function movePayload(config, fromUrl, toUrl) {
  if (fromUrl === toUrl) return null;
  const apps = [...config.apps];
  const from = apps.findIndex((a) => a.url === fromUrl);
  const to = apps.findIndex((a) => a.url === toUrl);
  if (from < 0 || to < 0) return null;
  const [moved] = apps.splice(from, 1);
  const grouped = config.layout === 'launcher' || config.layout === 'minimal';
  const target = apps[from < to ? to - 1 : to];
  const next = { ...moved, ...(grouped && { category: target.category || '' }) };
  if (!next.category) delete next.category;
  apps.splice(to, 0, next);
  return { title: config.title, layout: config.layout, accent: config.accent, apps };
}
