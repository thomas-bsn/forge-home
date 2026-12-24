import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchApps, webSearchUrl } from '../src/search.js';
import { downSentence, lastCheckOf, statusOf, statusText } from '../src/status.js';

const MIN = 60_000;
const NOW = 1_000 * MIN;
const up = (extra) => ({ name: 'Jellyfin', status: 'up', responseTime: 80, description: 'Films et séries', ...extra });
const down = (name, downSince = NOW) => ({ name, status: 'down', responseTime: 3000, downSince });

test('une app qui va bien, ou pas encore vérifiée, ne montre que sa description', () => {
  assert.equal(statusText(up(), NOW), 'Films et séries');
  assert.equal(statusText(up({ description: undefined }), NOW), undefined);
  assert.equal(statusText({ name: 'A', description: 'Notes' }, NOW), 'Notes');
});

test('une app lente donne son temps de réponse en secondes', () => {
  assert.equal(statusText(up({ responseTime: 1800 }), NOW), 'Lente, 1,8 s');
  assert.equal(statusText(up({ responseTime: 2010 }), NOW), 'Lente, 2,0 s');
  assert.equal(statusOf(up({ responseTime: 1000 })), 'up');
});

test('une app en panne dit depuis quand', () => {
  assert.equal(statusText(down('A', NOW - 12 * MIN), NOW), 'Hors ligne depuis 12 min');
  assert.equal(statusText(down('A', NOW), NOW), 'Hors ligne depuis moins d’une minute');
  assert.equal(statusText(down('A', NOW - 125 * MIN), NOW), 'Hors ligne depuis 2 h 05');
  assert.equal(statusText(down('A', null), NOW), 'Hors ligne');
});

test('l’en-tête nomme les apps en panne', () => {
  assert.equal(downSentence([up()]), null);
  assert.equal(downSentence([up(), down('Immich')]), 'Immich est hors ligne');
  assert.equal(downSentence([down('Immich'), down('Gitea'), up(), down('Traefik')]), 'Immich, Gitea et Traefik sont hors ligne');
});

test('« vérifié à » prend la vérification la plus ancienne, donc vraie pour toutes les apps', () => {
  assert.deepEqual(lastCheckOf([up({ checkedAt: 2000 }), { name: 'nouvelle' }, up({ checkedAt: 1000 })]), new Date(1000));
  assert.equal(lastCheckOf([{ name: 'nouvelle' }]), null);
});

const library = [
  { name: 'Jellyfin', category: 'Médias', description: 'Films et séries' },
  { name: 'Énergie' },
  { name: 'Portainer', category: 'Serveur' },
];
const names = (query) => searchApps(library, query).map((a) => a.name);

test('la recherche ignore accents et majuscules, dans le nom, la catégorie et la description', () => {
  assert.deepEqual(names('energie'), ['Énergie']);
  assert.deepEqual(names(' SÉRIES '), ['Jellyfin']);
  assert.deepEqual(names('medias'), ['Jellyfin']);
  assert.deepEqual(names(''), ['Jellyfin', 'Énergie', 'Portainer']);
  assert.deepEqual(names('undefined'), []);
});

test('la recherche web encode la requête', () => {
  assert.equal(webSearchUrl(' c# & été ? '), 'https://duckduckgo.com/?q=c%23%20%26%20%C3%A9t%C3%A9%20%3F');
});
