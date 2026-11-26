'use strict';

/**
 * Assistant de premier lancement et menu `config`.
 *
 * Les deux utilisent les mêmes définitions de champs (FIELDS). Toute la saisie passe
 * par un objet `ui` (ask/say/style) : la logique est donc testable sans terminal.
 *
 * Sécurité : aucun token Discord n'est jamais demandé. Si une saisie ressemble à un
 * token, elle est refusée sans être répétée à l'écran.
 */

const { APP_ID_RE, isValidHttpsUrl, isPlaceholderId, IMAGE_KEY_RE } = require('./config');
const { PRESETS, normalizeHex } = require('./theme');
const { getPath } = require('./configWriter');

// ───────────────────────────── Validation de saisies ─────────────────────────────

/** Une saisie qui ressemble à un token Discord (jamais demandé, jamais accepté). */
function looksLikeSecret(input) {
  const s = String(input).trim();
  return /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(s) || /^(mfa\.|bot\s)/i.test(s) || (s.length > 30 && !/\s/.test(s) && !/^\d+$/.test(s));
}

/** @returns {{ok:true, value:string}|{ok:false, reason:string}} */
function parseImageInput(input) {
  const v = String(input).trim();
  if (v === '' || v === '-') return { ok: true, value: '' };
  if (/^https?:\/\//i.test(v)) {
    if (!isValidHttpsUrl(v) || v.length > 256) {
      return { ok: false, reason: 'URL invalide : il faut une URL HTTPS directe (256 caractères max).' };
    }
    return { ok: true, value: v };
  }
  if (/^[a-zA-Z]:[\\/]/.test(v) || /^[\\/]/.test(v) || /\.(png|jpe?g|gif|webp)$/i.test(v)) {
    return {
      ok: false,
      reason:
        'Un fichier local ne peut pas être envoyé à Discord par cette application (cela exigerait un token, que Nexora ne demande jamais). ' +
        'Importez l\'image dans Developer Portal > Rich Presence > Art Assets puis tapez sa clé, ou donnez une URL HTTPS directe.',
    };
  }
  if (!IMAGE_KEY_RE.test(v)) {
    return { ok: false, reason: 'Clé invalide : lettres, chiffres, _ - . uniquement (comme dans Art Assets).' };
  }
  return { ok: true, value: v };
}

const YES = /^(o|oui|y|yes|true|1|on)$/i;
const NO = /^(n|non|no|false|0|off)$/i;

// ───────────────────────────── Contexte ─────────────────────────────

function makeCtx(cfg, { wizard = false } = {}) {
  const pending = {};
  return {
    wizard,
    pending,
    get: (p) => (p in pending ? pending[p] : getPath(cfg, p)),
    changed: (p) => p in pending,
    set: (changes) => Object.assign(pending, changes),
  };
}

function previewOf(ctx) {
  return {
    text: ctx.get('terminal.logo_text') || ctx.get('project.name'),
    color: ctx.get('terminal.color'),
    gradient_from: ctx.get('terminal.gradient_from'),
    gradient_to: ctx.get('terminal.gradient_to'),
  };
}

// ───────────────────────────── Gestionnaires de champs ─────────────────────────────

const ask = async (ui, q) => String(await ui.ask(q)).trim();

async function textField(ui, ctx, f) {
  const cur = f.suggest?.(ctx) ?? ctx.get(f.path) ?? '';
  if (f.help) ui.say(ui.s.dim(`  ${f.help}`));
  for (;;) {
    const hint = cur ? ` [${cur}]` : '';
    const ans = await ask(ui, `  ${f.label}${hint}${f.allowEmpty ? ' (- pour vider)' : ''} › `);
    if (ans === '') return { [f.path]: cur };
    if (ans === '-' && f.allowEmpty) return { [f.path]: '' };
    if (ans === '-') {
      ui.say(ui.s.err('  Ce champ ne peut pas être vide.'));
      continue;
    }
    if (f.max && ans.length > f.max) {
      ui.say(ui.s.err(`  ${f.max} caractères maximum.`));
      continue;
    }
    return { [f.path]: ans };
  }
}

async function boolField(ui, ctx, f) {
  const cur = !!ctx.get(f.path);
  if (f.help) ui.say(ui.s.dim(`  ${f.help}`));
  for (;;) {
    const ans = await ask(ui, `  ${f.label} (o/n) [${cur ? 'O' : 'N'}] › `);
    if (ans === '') return { [f.path]: cur };
    if (YES.test(ans)) return { [f.path]: true };
    if (NO.test(ans)) return { [f.path]: false };
    ui.say(ui.s.err('  Répondez par o (oui) ou n (non).'));
  }
}

async function appIdField(ui, ctx, f) {
  const cur = ctx.get(f.path);
  ui.say(ui.s.dim('  Developer Portal > votre application > General Information > Application ID.'));
  ui.say(ui.s.dim('  C\'est un nombre de 17 à 20 chiffres. Ne collez JAMAIS de token ni de mot de passe.'));
  for (;;) {
    const shown = isPlaceholderId(cur) ? '' : ` [${cur}]`;
    const ans = await ask(ui, `  ${f.label}${shown} › `);
    if (ans === '') {
      if (isPlaceholderId(cur)) ui.say(ui.s.dim('  Pas d\'ID pour l\'instant : utilisez "config" plus tard pour le renseigner.'));
      return { [f.path]: cur };
    }
    if (APP_ID_RE.test(ans)) return { [f.path]: ans };
    if (looksLikeSecret(ans)) {
      ui.say(ui.s.err('  Cette saisie ressemble à un token : elle est refusée. N\'en saisissez jamais ici, seul l\'Application ID (chiffres) est nécessaire.'));
    } else {
      ui.say(ui.s.err('  ID invalide : 17 à 20 chiffres attendus (sans espaces ni guillemets).'));
    }
  }
}

async function imageField(ui, ctx, f) {
  const cur = ctx.get(f.path) ?? '';
  if (f.help) ui.say(ui.s.dim(`  ${f.help}`));
  for (;;) {
    const ans = await ask(ui, `  ${f.label}${cur ? ` [${cur}]` : ''} (- pour désactiver) › `);
    if (ans === '') return { [f.path]: cur };
    const res = parseImageInput(ans);
    if (res.ok) return { [f.path]: res.value };
    ui.say(ui.s.err(`  ${res.reason}`));
  }
}

async function colorField(ui, ctx) {
  const names = Object.keys(PRESETS);
  for (;;) {
    ui.say(ui.s.dim('  Choisissez un dégradé :'));
    names.forEach((n, i) => ui.say(`   ${String(i + 1).padStart(2)}) ${ui.swatch(PRESETS[n].from, PRESETS[n].to)}  ${PRESETS[n].label}`));
    ui.say(`   ${String(names.length + 1).padStart(2)}) Personnalisé (deux codes hexadécimaux)`);
    const ans = await ask(ui, `  Numéro [${ctx.get('terminal.color')}] › `);
    if (ans === '') return {};

    let color;
    let from = '';
    let to = '';
    const n = Number(ans);
    if (Number.isInteger(n) && n >= 1 && n <= names.length) {
      color = names[n - 1];
    } else if (n === names.length + 1 || ans.toLowerCase() === 'c' || ans.toLowerCase() === 'custom') {
      color = 'custom';
      for (;;) {
        from = normalizeHex(await ask(ui, '  Couleur de départ (ex. #ff6600) › '));
        if (from) break;
        ui.say(ui.s.err('  Code invalide : 6 chiffres hexadécimaux, par exemple #ff6600.'));
      }
      for (;;) {
        to = normalizeHex(await ask(ui, '  Couleur d\'arrivée (ex. #00ffaa) › '));
        if (to) break;
        ui.say(ui.s.err('  Code invalide : 6 chiffres hexadécimaux, par exemple #00ffaa.'));
      }
    } else if (names.includes(ans.toLowerCase())) {
      color = ans.toLowerCase();
    } else {
      ui.say(ui.s.err('  Choix invalide.'));
      continue;
    }

    const changes = { 'terminal.color': color, 'terminal.gradient_from': from, 'terminal.gradient_to': to };
    ctx.set(changes);
    ui.previewLogo(previewOf(ctx));
    if (!ctx.wizard) return changes;
    if (/^n/i.test(await ask(ui, '  Cette couleur vous convient ? (O/n) › '))) continue;
    return changes;
  }
}

async function buttonField(ui, ctx, f) {
  const base = `presence.buttons.${f.key}`;
  const enabled = !!ctx.get(`${base}.enabled`);
  ui.say(ui.s.dim('  Visible par les autres utilisateurs uniquement (Discord ne vous montre pas vos propres boutons).'));
  for (;;) {
    const a = await ask(ui, `  Activer le bouton « ${f.label} » ? (o/n) [${enabled ? 'O' : 'N'}] › `);
    if (a === '' && !enabled) return { [`${base}.enabled`]: false };
    if (NO.test(a)) return { [`${base}.enabled`]: false };
    if (a === '' || YES.test(a)) break;
    ui.say(ui.s.err('  Répondez par o (oui) ou n (non).'));
  }
  const curLabel = ctx.get(`${base}.label`) || f.label;
  const label = (await ask(ui, `  Texte du bouton [${curLabel}] (32 caractères max) › `)) || curLabel;
  const curUrl = ctx.get(`${base}.url`) || '';
  for (;;) {
    const url = (await ask(ui, `  URL HTTPS${curUrl ? ` [${curUrl}]` : ''} › `)) || curUrl;
    if (isValidHttpsUrl(url)) {
      return { [`${base}.enabled`]: true, [`${base}.label`]: label.slice(0, 32), [`${base}.url`]: url };
    }
    ui.say(ui.s.err('  URL invalide : elle doit commencer par https:// (ex. https://exemple.com).'));
  }
}

// ───────────────────────────── Définition des champs ─────────────────────────────

const yn = (v) => (v ? 'oui' : 'non');

const FIELDS = {
  name: {
    label: 'Nom du projet', path: 'project.name', max: 128, run: textField,
    help: 'Affiché dans le logo, le titre de la fenêtre et comme nom de l\'activité Discord.',
  },
  logo_text: {
    label: 'Texte du logo ASCII', path: 'terminal.logo_text', max: 60, allowEmpty: true, run: textField,
    help: 'Texte dessiné en grandes lettres au lancement (lettres, chiffres, accents). Vide = nom du projet.',
  },
  tagline: {
    label: 'Slogan sous le logo', path: 'terminal.tagline', max: 80, allowEmpty: true, run: textField,
  },
  color: {
    label: 'Couleurs du terminal', path: 'terminal.color', run: colorField,
    show: (c) => (c.terminal.color === 'custom' ? `personnalisé ${c.terminal.gradient_from} → ${c.terminal.gradient_to}` : PRESETS[c.terminal.color]?.label ?? c.terminal.color),
  },
  ascii: { label: 'Logo ASCII au lancement', path: 'terminal.ascii_logo', run: boolField, show: (c) => yn(c.terminal.ascii_logo) },
  appid: {
    label: 'Application ID Discord', path: 'discord.application_id', run: appIdField,
    show: (c) => (isPlaceholderId(c.discord.application_id) ? '(non renseigné)' : c.discord.application_id),
  },
  details: {
    label: 'Ligne 1 de l\'activité (details)', path: 'presence.details', max: 128, allowEmpty: true, run: textField,
    suggest: (ctx) => (ctx.wizard && ctx.changed('project.name') ? `Connect to ${ctx.get('project.name')}` : undefined),
  },
  state: { label: 'Ligne 2 de l\'activité (state)', path: 'presence.state', max: 128, allowEmpty: true, run: textField },
  large: {
    label: 'Logo de l\'activité (grande image)', path: 'presence.images.large', run: imageField,
    help: 'Clé d\'une image d\'Art Assets (Developer Portal) OU URL HTTPS directe d\'une image.',
  },
  large_text: {
    label: 'Texte au survol du logo', path: 'presence.images.large_text', max: 128, allowEmpty: true, run: textField,
    suggest: (ctx) => (ctx.wizard && ctx.changed('project.name') ? ctx.get('project.name') : undefined),
  },
  small: {
    label: 'Petite image (icône)', path: 'presence.images.small', run: imageField,
    help: 'Optionnel. Même format que le logo : clé Art Assets ou URL HTTPS.',
  },
  small_text: { label: 'Texte au survol de l\'icône', path: 'presence.images.small_text', max: 128, allowEmpty: true, run: textField },
  elapsed: { label: 'Afficher le temps écoulé', path: 'presence.show_elapsed_time', run: boolField, show: (c) => yn(c.presence.show_elapsed_time) },
  resume: {
    label: 'Reprendre le chrono au relancement', path: 'presence.resume_elapsed_time', run: boolField,
    help: 'Le temps cumulé est sauvegardé et repart de là où il s\'était arrêté.',
    show: (c) => yn(c.presence.resume_elapsed_time),
  },
  btn_website: {
    label: 'Website', key: 'website', run: buttonField,
    show: (c) => (c.presence.buttons.website.enabled ? `${c.presence.buttons.website.label} → ${c.presence.buttons.website.url}` : 'désactivé'),
  },
  btn_discord: {
    label: 'Discord', key: 'discord', run: buttonField,
    show: (c) => (c.presence.buttons.discord.enabled ? `${c.presence.buttons.discord.label} → ${c.presence.buttons.discord.url}` : 'désactivé'),
  },
  auto_connect: { label: 'Connexion automatique au lancement', path: 'discord.auto_connect', run: boolField, show: (c) => yn(c.discord.auto_connect) },
  reconnect: { label: 'Reconnexion automatique', path: 'discord.reconnect', run: boolField, show: (c) => yn(c.discord.reconnect) },
  animations: { label: 'Animations du terminal', path: 'terminal.animations', run: boolField, show: (c) => yn(c.terminal.animations) },
  logs: { label: 'Afficher les logs', path: 'terminal.show_logs', run: boolField, show: (c) => yn(c.terminal.show_logs) },
};

for (const [id, f] of Object.entries(FIELDS)) {
  f.id = id;
  if (!f.show) f.show = (c) => String(getPath(c, f.path) || '(vide)');
}

const WIZARD_STEPS = [
  'name', 'logo_text', 'color', 'appid', 'details', 'state',
  'large', 'large_text', 'small', 'small_text', 'elapsed', 'resume', 'btn_website', 'btn_discord',
];

const MENU_ITEMS = [
  'name', 'logo_text', 'tagline', 'color', 'ascii', 'appid', 'details', 'state',
  'large', 'large_text', 'small', 'small_text', 'elapsed', 'resume',
  'btn_website', 'btn_discord', 'auto_connect', 'reconnect', 'animations', 'logs',
];

// ───────────────────────────── Assistant de premier lancement ─────────────────────────────

/**
 * @returns {Promise<{skipped:boolean, changes:object}>}
 */
async function runWizard(ui, cfg, { intro = true } = {}) {
  const { s } = ui;
  const ctx = makeCtx(cfg, { wizard: true });

  if (intro) {
    ui.say(s.title('  Bienvenue ! Configurons votre Rich Presence.'));
    ui.say(s.dim('  Appuyez sur Entrée pour garder la valeur proposée [entre crochets].'));
    ui.say(s.dim('  Vous pourrez tout modifier plus tard avec les commandes "config" et "setup".'));
    ui.say('');
    const go = await ask(ui, '  Lancer l\'assistant maintenant ? (O/n) › ');
    if (NO.test(go)) return { skipped: true, changes: {} };
  }

  const total = WIZARD_STEPS.length;
  for (let i = 0; i < total; i++) {
    const f = FIELDS[WIZARD_STEPS[i]];
    ui.say('');
    ui.say(s.title(`  Étape ${i + 1}/${total} — ${f.label}`));
    const changes = await f.run(ui, ctx, f);
    if (changes) ctx.set(changes);
    if (f.id === 'name' || f.id === 'logo_text') ui.previewLogo(previewOf(ctx));
  }

  const view = deepView(cfg, ctx.pending);
  ui.say('');
  ui.say(s.title('  Récapitulatif'));
  for (const id of ['name', 'logo_text', 'color', 'appid', 'details', 'state', 'large', 'large_text', 'small', 'elapsed', 'resume', 'btn_website', 'btn_discord']) {
    ui.say(`   ${s.dim(FIELDS[id].label.padEnd(36))} ${FIELDS[id].show(view)}`);
  }
  ui.say('');
  if (NO.test(await ask(ui, '  Enregistrer cette configuration ? (O/n) › '))) return { skipped: true, changes: {} };

  ctx.set({ 'settings.setup_completed': true });
  return { skipped: false, changes: { ...ctx.pending } };
}

/** Vue de la configuration avec les changements en attente appliqués (pour l'affichage). */
function deepView(cfg, pending) {
  const out = JSON.parse(JSON.stringify(cfg));
  for (const [dotted, value] of Object.entries(pending)) {
    const keys = dotted.split('.');
    let o = out;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    o[keys.at(-1)] = value;
  }
  return out;
}

// ───────────────────────────── Menu de configuration ─────────────────────────────

/**
 * @param {object} ui
 * @param {() => object} getCfg configuration courante
 * @param {(changes:object) => Promise<{ok:boolean, errors?:string[]}>} apply écrit + recharge
 */
async function runConfigMenu(ui, getCfg, apply) {
  const { s } = ui;
  for (;;) {
    const cfg = getCfg();
    ui.say('');
    ui.say(s.title('  Configuration'));
    MENU_ITEMS.forEach((id, i) => {
      const f = FIELDS[id];
      ui.say(`   ${s.key(String(i + 1).padStart(2))}) ${f.label.padEnd(36)} ${s.dim(f.show(cfg))}`);
    });
    ui.say(`   ${s.key(' 0')}) Terminer`);

    const ans = await ask(ui, '  Numéro › ');
    if (ans === '' || ans === '0' || /^(q|quit|exit|retour)$/i.test(ans)) return;
    const f = FIELDS[MENU_ITEMS[Number(ans) - 1]];
    if (!f) {
      ui.say(s.err('  Choix invalide.'));
      continue;
    }
    ui.say('');
    ui.say(s.title(`  ${f.label}`));
    const proposed = (await f.run(ui, makeCtx(cfg), f)) ?? {};
    // Ne réécrit que ce qui change réellement (Entrée = garder la valeur).
    const changes = Object.fromEntries(Object.entries(proposed).filter(([k, v]) => getPath(cfg, k) !== v));
    if (!Object.keys(changes).length) continue;
    const res = await apply(changes);
    if (res.ok) ui.say(s.ok('  ✔ Enregistré.'));
    else (res.errors ?? []).forEach((e) => ui.say(s.err(`  ✖ ${e}`)));
  }
}

module.exports = {
  runWizard,
  runConfigMenu,
  parseImageInput,
  looksLikeSecret,
  FIELDS,
  WIZARD_STEPS,
  MENU_ITEMS,
};
