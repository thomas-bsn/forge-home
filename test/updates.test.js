import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE, isRestarting, nextDelay, nextUpdates, updatesLabel } from '../src/updates.js';

const project = (extra) => ({ id: 'yard', self: false, state: 'ok', behind: 0, finishedAt: null, ...extra });
const home = (extra) => project({ id: 'home', self: true, ...extra });
const answer = (...projects) => ({ data: { available: true, projects } });
const failure = (status) => ({ error: Object.assign(new Error('raté'), { status }) });
// Enchaîne les réponses reçues, une par seconde.
const follow = (...events) => events.reduce((state, event, i) => nextUpdates(state, event, i * 1000), IDLE);

test('le bouton compte les projets en retard ou échoués, et annonce une mise à jour en cours', () => {
  assert.equal(updatesLabel([project()]), null);
  assert.equal(updatesLabel([project({ error: 'dépôt injoignable' })]), null);
  assert.equal(updatesLabel([project({ behind: 3 }), home()]), '1 mise à jour');
  assert.equal(updatesLabel([project({ behind: 3 }), home({ state: 'failed' })]), '2 mises à jour');
  assert.equal(updatesLabel([project({ behind: 3 }), home({ state: 'pending' })]), 'Mise à jour en cours');
  assert.equal(updatesLabel([project({ state: 'running' })]), 'Mise à jour en cours');
});

test('sans droit ou sans réponse au repos, rien à montrer', () => {
  for (const status of [401, 403, 502, undefined]) {
    const state = follow(failure(status));
    assert.equal(updatesLabel(state.projects), null);
    assert.equal(isRestarting(state), false);
  }
  assert.deepEqual(follow(answer(project({ behind: 1 })), failure(403)).projects, []);
});

test('la page se recharge une seule fois, quand sa propre mise à jour a réussi', () => {
  const running = home({ state: 'running' });
  assert.equal(follow(answer(home({ finishedAt: 5 }))).stale, false);
  assert.equal(follow(answer(running)).stale, false);
  assert.equal(follow(answer(running), answer(home({ finishedAt: 5 }))).stale, true);
  assert.equal(follow(answer(running), failure(), failure(502), answer(running), answer(home({ finishedAt: 5 }))).stale, true);
  assert.equal(follow(answer(running), answer(home({ state: 'failed', finishedAt: 5 }))).stale, false);
  assert.equal(follow(answer(home({ state: 'failed', finishedAt: 5 })), answer(home({ state: 'pending', finishedAt: 5 })), answer(home({ finishedAt: 9 }))).stale, true);
});

test('un 403 du proxy pendant le redémarrage est une coupure, pas une session expirée', () => {
  const running = answer(home({ state: 'running' }));
  assert.equal(isRestarting(follow(running, failure(403))), true);
  assert.equal(follow(running, failure(403), answer(home({ finishedAt: 5 }))).stale, true);
});

test('la mise à jour d’un autre projet ne recharge pas la page', () => {
  assert.equal(follow(answer(home(), project({ state: 'running' })), answer(home(), project({ finishedAt: 5 }))).stale, false);
});

test('la fin est vue même si le script est resté muet entre-temps', () => {
  const muted = { data: { available: false, projects: [] } };
  assert.equal(follow(answer(home({ state: 'running' })), muted, answer(home({ finishedAt: 5 }))).stale, true);
});

test('une coupure est un redémarrage si la page se met à jour elle-même, pas pour un autre projet', () => {
  for (const status of [undefined, 404, 502]) {
    assert.equal(isRestarting(follow(answer(home({ state: 'running' })), failure(status))), true);
  }
  assert.equal(isRestarting(follow(answer(project({ state: 'running' })), failure())), false);
  assert.equal(isRestarting(follow(answer(home({ state: 'running' })), failure(), answer(home({ state: 'running' })))), false);
});

test('après 2 minutes sans réponse la page est déclarée perdue, puis retrouvée si elle répond', () => {
  const down = nextUpdates(follow(answer(home({ state: 'running' }))), failure(), 0);
  assert.equal(nextUpdates(down, failure(), 119_000).lost, false);
  const lost = nextUpdates(down, failure(), 120_000);
  assert.equal(lost.lost, true);
  assert.equal(nextUpdates(lost, answer(home({ state: 'running' })), 130_000).lost, false);
});

test('interrogation serrée seulement pendant une mise à jour', () => {
  const idle = follow(answer(project({ behind: 1 })));
  const busy = follow(answer(home({ state: 'pending' })));
  assert.equal(nextDelay(busy, false), 2000);
  assert.equal(nextDelay(nextUpdates(busy, failure(), 0), false), 2000);
  assert.ok(nextDelay(idle, false) >= 60_000);
  assert.ok(nextDelay(idle, true) >= 10_000);
});
