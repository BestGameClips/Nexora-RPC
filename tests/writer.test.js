'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyChanges, isKnownPath, coerceForPath } = require('../src/configWriter');
const { loadConfig } = require('../src/config');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-w-')), 'config.yml');

test('crée le fichier depuis le modèle et applique les changements', () => {
  const f = tmp();
  const r = applyChanges(f, { 'project.name': 'MON PROJET', 'discord.application_id': '123456789012345678' });
  assert.equal(r.ok, true);
  const back = loadConfig(f);
  assert.equal(back.config.project.name, 'MON PROJET');
  assert.equal(back.config.discord.application_id, '123456789012345678');
});

test('conserve les commentaires du fichier', () => {
  const f = tmp();
  applyChanges(f, { 'presence.show_elapsed_time': false });
  const text = fs.readFileSync(f, 'utf8');
  assert.match(text, /# se connecter automatiquement au lancement/);
  assert.match(text, /show_elapsed_time: false/);
});

test('refuse sans rien écrire quand le résultat est invalide', () => {
  const f = tmp();
  applyChanges(f, { 'project.name': 'AVANT' });
  const before = fs.readFileSync(f, 'utf8');
  const r = applyChanges(f, { 'discord.application_id': 'pas-un-id' });
  assert.equal(r.ok, false);
  assert.equal(fs.readFileSync(f, 'utf8'), before);
});

test('refuse de modifier un fichier dont le YAML est cassé', () => {
  const f = tmp();
  fs.writeFileSync(f, 'discord:\n  reconnect: [\n');
  const r = applyChanges(f, { 'project.name': 'X' });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /erreur YAML/);
});

test('couleurs personnalisées et URL d\'image acceptées', () => {
  const f = tmp();
  const r = applyChanges(f, {
    'terminal.color': 'custom',
    'terminal.gradient_from': '#ff6600',
    'terminal.gradient_to': '#00ffaa',
    'presence.images.large': 'https://exemple.com/logo.png',
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings.filter((w) => /images|custom/.test(w)), []);
});

test('image invalide : avertissement (ignorée), pas d\'erreur', () => {
  const f = tmp();
  const r = applyChanges(f, { 'presence.images.large': 'http://pas-https.com/a.png' });
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((w) => w.includes('presence.images.large')));
});

test('isKnownPath / coerceForPath', () => {
  assert.equal(isKnownPath('presence.state'), true);
  assert.equal(isKnownPath('presence'), false);
  assert.equal(isKnownPath('inconnu.cle'), false);
  assert.deepEqual(coerceForPath('discord.reconnect', 'non'), { ok: true, value: false });
  assert.equal(coerceForPath('discord.reconnect', 'peut-être').ok, false);
  assert.deepEqual(coerceForPath('presence.state', 'Hello'), { ok: true, value: 'Hello' });
});
