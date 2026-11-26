'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig, ensureConfigFile, validate, getDefaultConfig, isValidHttpsUrl } = require('../src/config');

function tmpFile(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-'));
  const file = path.join(dir, 'config.yml');
  if (content !== undefined) fs.writeFileSync(file, content, 'utf8');
  return file;
}

test('crée config.yml s\'il est absent, puis le charge', () => {
  const file = tmpFile();
  assert.equal(ensureConfigFile(file), true);
  assert.equal(ensureConfigFile(file), false);
  const r = loadConfig(file);
  assert.equal(r.ok, true);
  assert.equal(r.config.presence.details, 'Connect to Nexora');
  assert.equal(r.config.presence.images.large, 'nexora_logo');
  // Application ID par défaut = avertissement, pas une erreur
  assert.ok(r.warnings.some((w) => w.includes('application_id')));
});

test('fusionne avec les valeurs par défaut quand des clés manquent', () => {
  const r = loadConfig(tmpFile('discord:\n  application_id: "123456789012345678"\n'));
  assert.equal(r.ok, true);
  assert.equal(r.config.terminal.color, 'purple');
  assert.equal(r.config.presence.show_elapsed_time, true);
});

test('accepte un BOM UTF-8 (Notepad)', () => {
  const r = loadConfig(tmpFile('\ufeffdiscord:\n  application_id: "123456789012345678"\n'));
  assert.equal(r.ok, true);
});

test('YAML invalide : erreur avec ligne et colonne', () => {
  const r = loadConfig(tmpFile('discord:\n  application_id: "123\n   reconnect: [\n'));
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /ligne \d+/);
});

test('application_id non quoté (nombre) est refusé avec explication', () => {
  const r = loadConfig(tmpFile('discord:\n  application_id: 123456789012345678\n'));
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /guillemets/);
});

test('application_id mal formé est une erreur', () => {
  const r = loadConfig(tmpFile('discord:\n  application_id: "abc123"\n'));
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /application_id/);
});

test('mauvais types détectés', () => {
  const cfg = getDefaultConfig();
  cfg.presence.show_elapsed_time = 'oui';
  cfg.discord.reconnect = 1;
  const { errors } = validate(cfg);
  assert.equal(errors.length, 2);
});

test('bouton activé avec URL non HTTPS : avertissement (bouton ignoré)', () => {
  const cfg = getDefaultConfig();
  cfg.discord.application_id = '123456789012345678';
  cfg.presence.buttons.website = { enabled: true, label: 'Website', url: 'http://exemple.com' };
  const { errors, warnings } = validate(cfg);
  assert.equal(errors.length, 0);
  assert.ok(warnings.some((w) => w.includes('buttons.website.url')));
});

test('isValidHttpsUrl', () => {
  assert.equal(isValidHttpsUrl('https://exemple.com/x?y=1'), true);
  assert.equal(isValidHttpsUrl('http://exemple.com'), false);
  assert.equal(isValidHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isValidHttpsUrl('discord.gg/abc'), false);
  assert.equal(isValidHttpsUrl(''), false);
  assert.equal(isValidHttpsUrl('https://' + 'a'.repeat(600) + '.com'), false);
});
