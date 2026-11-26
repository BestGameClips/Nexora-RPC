'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runWizard, runConfigMenu, parseImageInput, looksLikeSecret } = require('../src/setup');
const { applyChanges } = require('../src/configWriter');
const { getDefaultConfig, loadConfig } = require('../src/config');
const { PRESETS } = require('../src/theme');

/** Faux terminal : réponses scriptées, sortie capturée. */
function fakeUi(answers) {
  const queue = [...answers];
  const said = [];
  const id = (t) => t;
  return {
    said,
    s: { title: id, dim: id, ok: id, err: id, key: id },
    ask: async (q) => {
      said.push(`? ${q}`);
      assert.ok(queue.length, `plus de réponse scriptée pour : ${q}`);
      return queue.shift();
    },
    say: (l) => said.push(l),
    swatch: () => '██',
    previewLogo: (o) => said.push(`[logo:${o.text}:${o.color}]`),
    presets: PRESETS,
    remaining: () => queue.length,
  };
}
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-s-')), 'config.yml');

test('parseImageInput : clé, URL HTTPS, désactivation, refus du fichier local', () => {
  assert.deepEqual(parseImageInput('nexora_logo'), { ok: true, value: 'nexora_logo' });
  assert.deepEqual(parseImageInput('-'), { ok: true, value: '' });
  assert.deepEqual(parseImageInput('https://exemple.com/a.png'), { ok: true, value: 'https://exemple.com/a.png' });
  assert.equal(parseImageInput('http://exemple.com/a.png').ok, false);
  const local = parseImageInput('C:\\Users\\moi\\logo.png');
  assert.equal(local.ok, false);
  assert.match(local.reason, /Art Assets/);
  assert.equal(parseImageInput('mon logo!').ok, false);
});

test('looksLikeSecret : détecte les tokens, accepte un Application ID', () => {
  assert.equal(looksLikeSecret("FAKE_DISCORD_TOKEN_FOR_TESTS"), true);
  assert.equal(looksLikeSecret('x'.repeat(40)), true);
  assert.equal(looksLikeSecret('123456789012345678'), false);
});

test('assistant complet : valeurs saisies → config.yml valide', async () => {
  const f = tmp();
  applyChanges(f, {}); // crée le fichier depuis le modèle
  const cfg = loadConfig(f).config;
  const ui = fakeUi([
    'o',                               // lancer l'assistant
    'ASTRAL CORE',                     // nom
    '',                                // logo_text : garder (vide)
    '8', '#ff6600', '#00ffaa', '',     // couleurs : personnalisé → hex → hex → convient (défaut)
    'token-xyz',                       // appid : invalide (refusé)
    '987654321098765432',              // appid valide
    '',                                // details : suggestion "Connect to ASTRAL CORE"
    'Bientôt disponible',              // state
    'C:\\logo.png',                    // image locale : refusée
    'https://exemple.com/logo.png',    // image URL
    '',                                // large_text : suggestion = nom
    '-',                               // pas de petite image
    '',                                // small_text
    'o',                               // temps écoulé
    'n',                               // reprise du chrono : non
    'o', 'Mon site', 'http://nope', 'https://astral.example', // bouton website (URL invalide puis valide)
    'n',                               // bouton discord : non
    'o',                               // enregistrer
  ]);
  const out = await runWizard(ui, cfg);
  assert.equal(ui.remaining(), 0, 'toutes les réponses consommées');
  assert.equal(out.skipped, false);
  const r = applyChanges(f, out.changes);
  assert.equal(r.ok, true, JSON.stringify(r.errors));

  const c = loadConfig(f).config;
  assert.equal(c.project.name, 'ASTRAL CORE');
  assert.equal(c.terminal.color, 'custom');
  assert.equal(c.terminal.gradient_from, '#ff6600');
  assert.equal(c.discord.application_id, '987654321098765432');
  assert.equal(c.presence.details, 'Connect to ASTRAL CORE');
  assert.equal(c.presence.state, 'Bientôt disponible');
  assert.equal(c.presence.images.large, 'https://exemple.com/logo.png');
  assert.equal(c.presence.images.large_text, 'ASTRAL CORE');
  assert.equal(c.presence.images.small, '');
  assert.equal(c.presence.resume_elapsed_time, false);
  assert.deepEqual(c.presence.buttons.website, { enabled: true, label: 'Mon site', url: 'https://astral.example' });
  assert.equal(c.presence.buttons.discord.enabled, false);
  assert.equal(c.settings.setup_completed, true);

  const text = ui.said.join('\n');
  assert.match(text, /ressemble à un token|ID invalide/);
  assert.match(text, /Art Assets/);
  assert.match(text, /URL invalide/);
  assert.match(text, /\[logo:ASTRAL CORE:custom\]/);
});

test('assistant : refus de lancer ou de enregistrer = rien à écrire', async () => {
  const cfg = getDefaultConfig();
  let out = await runWizard(fakeUi(['n']), cfg);
  assert.equal(out.skipped, true);
  assert.deepEqual(out.changes, {});

  const answers = ['o', ...Array(14).fill(''), 'n']; // 14 étapes en Entrée, puis refus d'enregistrer
  out = await runWizard(fakeUi(answers), cfg);
  assert.equal(out.skipped, true);
});

test('menu config : modifie un champ, ignore Entrée, applique via le callback', async () => {
  const f = tmp();
  applyChanges(f, {});
  let cfg = loadConfig(f).config;
  const applied = [];
  const apply = async (changes) => {
    applied.push(changes);
    const r = applyChanges(f, changes);
    if (r.ok) cfg = r.config;
    return r;
  };
  const ui = fakeUi([
    '7', 'Nouvelle ligne',   // details
    '8', '',                 // state : Entrée = garder → aucun changement appliqué
    '6', 'abc',              // appid invalide…
    '123456789012345678',    // … puis valide
    '0',
  ]);
  await runConfigMenu(ui, () => cfg, apply);
  assert.equal(ui.remaining(), 0);
  assert.equal(applied.length, 2);
  assert.deepEqual(applied[0], { 'presence.details': 'Nouvelle ligne' });
  assert.deepEqual(applied[1], { 'discord.application_id': '123456789012345678' });
  assert.equal(loadConfig(f).config.presence.details, 'Nouvelle ligne');
});
