import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appsFromJson, appsToJson, initialForm, movePayload, toPayload } from '../src/settings/payload.js';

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
