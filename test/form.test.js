import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appsFromJson, appsToJson, initialForm, isDirty, listedApps, movePayload, previewConfig, toPayload, validateForm } from '../src/settings/payload.js';

const app = (name, extra) => ({ name, url: `http://${name}.lan`, category: '', ...extra });
const config = (layout, apps) => ({ title: 'Test', layout, accent: 'rose', apps, auth: { mode: 'none' } });

test('ouvrir puis enregistrer l’éditeur conserve accent et featured', () => {
  const payload = toPayload(initialForm(config('panels', [app('a', { featured: true }), app('b')])));
  assert.equal(payload.accent, 'rose');
  assert.deepEqual(payload.apps.map((a) => a.featured), [true, false]);
});

test('au premier lancement, panels et indigo', () => {
  const { layout, accent } = toPayload(initialForm(null));
  assert.deepEqual([layout, accent], ['panels', 'indigo']);
});

test('export puis import JSON conserve featured', () => {
  const json = appsToJson([app('a', { featured: true }), app('b', { featured: false })]);
  assert.deepEqual(JSON.parse(json), [
    { name: 'a', url: 'http://a.lan', featured: true },
    { name: 'b', url: 'http://b.lan' },
  ]);
  assert.deepEqual(appsFromJson(json).map((a) => a.featured), [true, false]);
});

test('un glisser-déposer conserve accent et featured', () => {
  const apps = [app('a', { featured: true, category: 'X' }), app('b', { category: 'Y' }), app('c', { featured: true })];
  assert.deepEqual(movePayload(config('launcher', apps), 'http://a.lan', 'http://b.lan'), {
    title: 'Test',
    layout: 'launcher',
    accent: 'rose',
    apps: [app('b', { category: 'Y' }), app('a', { featured: true, category: 'Y' }), app('c', { featured: true })],
  });
});

test('dans Panneaux l’app déplacée prend la catégorie de la cible, pas dans Tableau de bord', () => {
  const apps = [app('a', { category: 'X' }), app('b', { category: 'Y' })];
  const categoryIn = (layout) => movePayload(config(layout, apps), 'http://a.lan', 'http://b.lan').apps.find((a) => a.name === 'a').category;
  assert.deepEqual(['panels', 'launcher', 'minimal', 'dashboard'].map(categoryIn), ['Y', 'Y', 'Y', 'X']);
});

test('dans Panneaux, glisser vers une app mise en avant ou en glisser une ne change que l’ordre', () => {
  const apps = [app('a', { category: 'X' }), app('b', { category: 'Y', featured: true }), app('c', { category: 'Z' })];
  const move = (layout, from, to) => movePayload(config(layout, apps), `http://${from}.lan`, `http://${to}.lan`).apps.map((a) => a.name + a.category);
  assert.deepEqual(move('panels', 'a', 'b'), ['bY', 'aX', 'cZ']);
  assert.deepEqual(move('panels', 'b', 'c'), ['aX', 'cZ', 'bY']);
  assert.deepEqual(move('launcher', 'a', 'b'), ['bY', 'aY', 'cZ']);
});

test('déplacer une app sur elle-même ou depuis une app inconnue ne fait rien', () => {
  const cfg = config('panels', [app('a')]);
  assert.equal(movePayload(cfg, 'http://a.lan', 'http://a.lan'), null);
  assert.equal(movePayload(cfg, 'un texte', 'http://a.lan'), null);
});

test('un brouillon n’est modifié que si l’utilisateur a changé quelque chose', () => {
  const cfg = config('panels', [app('a', { featured: true }), app('b')]);
  const form = initialForm(cfg);
  assert.equal(isDirty(form, cfg), false);
  assert.equal(isDirty({ ...form, apps: appsFromJson(appsToJson(form.apps)) }, cfg), false);
  assert.equal(isDirty({ ...form, title: 'Autre' }, cfg), true);
  assert.equal(isDirty({ ...form, apps: [...form.apps].reverse() }, cfg), true);
  assert.equal(isDirty({ ...form, auth: { ...form.auth, password: 'secret' } }, cfg), true);
  assert.equal(isDirty({ ...form, newUrl: 'x.lan' }, cfg), true);
  assert.equal(isDirty({ ...form, json: '[' }, cfg), true);
});

test('une adresse collée sans cliquer sur Ajouter est quand même envoyée', () => {
  const form = initialForm(config('panels', [app('a')]));
  assert.deepEqual(toPayload({ ...form, newUrl: ' ' }).apps.map((a) => a.url), ['http://a.lan']);
  const [, added] = toPayload({ ...form, newUrl: ' b.lan ' }).apps;
  assert.equal(added.url, 'b.lan');
  assert.equal(added.name, '');
});

test('un JSON modifié mais pas appliqué, ou une adresse vide, bloque l’enregistrement', () => {
  const form = initialForm(config('panels', [app('a')]));
  assert.equal(validateForm(form, { mode: 'none' }), null);
  assert.match(validateForm({ ...form, json: '[]' }, { mode: 'none' }), /JSON/);
  assert.match(validateForm({ ...form, apps: [{ ...form.apps[0], url: ' ' }] }, { mode: 'none' }), /« a »/);
});

test('l’aperçu montre le brouillon : nom deviné, adresse complétée, icône seulement si le serveur connaît l’app', () => {
  const cfg = { ...config('panels', [app('a')]), favicon: null, canEdit: true };
  const form = { ...initialForm(cfg), title: ' ', layout: 'minimal', accent: 'green', newUrl: 'www.jellyfin.exemple.fr' };
  const page = previewConfig(form, cfg);
  assert.deepEqual([page.title, page.layout, page.accent, page.canEdit], ['Mes apps', 'minimal', 'green', true]);
  assert.deepEqual(
    page.apps.map((a) => [a.name, a.url, a.favicon]),
    [
      ['a', 'http://a.lan', '/api/favicon?url=http%3A%2F%2Fa.lan'],
      ['Jellyfin', 'https://www.jellyfin.exemple.fr', undefined],
    ],
  );
});

test('l’aperçu ignore les adresses vides ou en double, la liste de l’éditeur les garde', () => {
  const cfg = config('panels', [app('a'), app('b')]);
  const form = initialForm(cfg);
  form.apps[1] = { ...form.apps[1], url: '' };
  form.newUrl = 'http://a.lan';
  assert.deepEqual(previewConfig(form, cfg).apps.map((a) => a.name), ['a']);
  assert.deepEqual(listedApps(form.apps, cfg).map((a) => a.name), ['a', 'b']);
});

test('le nom deviné d’une adresse IP ou invalide est l’adresse elle-même', () => {
  const names = (urls) => listedApps(appsFromJson(JSON.stringify(urls)), null).map((a) => a.name);
  assert.deepEqual(names(['http://192.168.1.10:8096/web', 'grafana.lan:3000', 'http://']), ['192.168.1.10:8096', 'Grafana', 'http://']);
});
