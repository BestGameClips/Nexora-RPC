'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderLogo, decompose } = require('../src/logo');

test('logo : 5 lignes pour un texte sans accent, largeur contenue', () => {
  const lines = renderLogo('NEXORA RPC', 80);
  assert.equal(lines.length, 5);
  assert.ok(Math.max(...lines.map((l) => l.length)) <= 76);
});

test('logo : une ligne d\'accent supplémentaire pour É', () => {
  const lines = renderLogo('Hystéria', 80);
  assert.equal(lines.length, 6);
  assert.ok(lines[0].includes('´'));
});

test('logo : minuscules, chiffres et symboles', () => {
  const lines = renderLogo('nexora-2026', 120);
  assert.ok(lines && lines.length === 5);
});

test('logo : retour à la ligne si le texte est trop large', () => {
  const lines = renderLogo('Mon Super Projet Gaming Edition 2026', 60);
  assert.ok(lines.length > 5, 'plusieurs lignes de logo');
  assert.ok(Math.max(...lines.map((l) => l.length)) <= 56);
});

test('logo : null si rien de dessinable ou mot trop large', () => {
  assert.equal(renderLogo('', 80), null);
  assert.equal(renderLogo('🙂🙂', 80), null);
  assert.equal(renderLogo('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 40), null);
});

test('decompose : accents marqués, emoji ignorés', () => {
  assert.deepEqual(decompose('é🙂'), [{ ch: 'E', accent: true }]);
});
