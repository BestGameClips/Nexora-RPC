'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ElapsedTimer } = require('../src/timer');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-timer-')), 'state.json');

test('format hh:mm:ss', () => {
  assert.equal(ElapsedTimer.format(0), '00:00:00');
  assert.equal(ElapsedTimer.format(3661000), '01:01:01');
  assert.equal(ElapsedTimer.format(100 * 3600000), '100:00:00');
});

test('reprend là où il s\'est arrêté (entre deux lancements)', () => {
  const file = tmp();
  const a = new ElapsedTimer(file);
  a.configure(true);
  a.start(1_000_000);
  a.pause(1_000_000 + 90_000); // 1 min 30
  assert.equal(a.elapsedMs(), 90_000);

  const b = new ElapsedTimer(file); // « nouveau lancement »
  b.configure(true);
  assert.equal(b.elapsedMs(), 90_000);
  b.start(5_000_000);
  assert.equal(b.elapsedMs(5_030_000), 120_000); // +30 s
  assert.equal(b.startTimestamp(5_030_000), 5_030_000 - 120_000);
});

test('le temps déconnecté n\'est pas compté', () => {
  const t = new ElapsedTimer(tmp());
  t.configure(true);
  t.start(0);
  t.pause(10_000);
  assert.equal(t.elapsedMs(999_999), 10_000);
  t.start(1_000_000);
  assert.equal(t.elapsedMs(1_005_000), 15_000);
});

test('reset remet à zéro', () => {
  const file = tmp();
  const t = new ElapsedTimer(file);
  t.configure(true);
  t.start(0);
  t.pause(60_000);
  t.reset();
  const u = new ElapsedTimer(file);
  u.configure(true);
  assert.equal(u.elapsedMs(), 0);
});

test('reprise désactivée : repart de zéro et supprime state.json', () => {
  const file = tmp();
  const a = new ElapsedTimer(file);
  a.configure(true);
  a.start(0);
  a.pause(60_000);
  assert.ok(fs.existsSync(file));
  const b = new ElapsedTimer(file);
  b.configure(false);
  assert.equal(b.elapsedMs(), 0);
  assert.equal(fs.existsSync(file), false);
});

test('state.json corrompu : repart de zéro sans erreur', () => {
  const file = tmp();
  fs.writeFileSync(file, '{pas du json');
  const t = new ElapsedTimer(file);
  t.configure(true);
  assert.equal(t.elapsedMs(), 0);
});
