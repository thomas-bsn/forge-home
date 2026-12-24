// Recherche commune à toutes les interfaces (sans JSX, donc testable avec node).
const normalize = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function searchApps(apps, query) {
  const q = normalize(query.trim());
  return apps.filter((a) => [a.name, a.category, a.description].some((field) => field && normalize(field).includes(q)));
}

export const webSearchUrl = (query) => `https://duckduckgo.com/?q=${encodeURIComponent(query.trim())}`;
