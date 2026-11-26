'use strict';

/**
 * Module de configuration : localisation, création, chargement,
 * validation et surveillance du fichier config.yml externe.
 */

const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { COLOR_NAMES, normalizeHex } = require('./theme');

// ───────────────────────────── Chemins ─────────────────────────────

function isSea() {
  try {
    return require('node:sea').isSea();
  } catch {
    return false;
  }
}

/** Dossier de référence : à côté du .exe (SEA) ou racine du projet (dev). */
function getBaseDir() {
  if (isSea()) return path.dirname(process.execPath);
  return path.resolve(__dirname, '..');
}

function resolveConfigPath(argv = process.argv) {
  const i = argv.indexOf('--config');
  if (i !== -1 && argv[i + 1]) return path.resolve(argv[i + 1]);
  if (process.env.NEXORA_CONFIG) return path.resolve(process.env.NEXORA_CONFIG);
  return path.join(getBaseDir(), 'config.yml');
}

// ─────────────────────── Configuration par défaut ───────────────────────

const DEFAULT_CONFIG_YAML = `# ════════════════════════════════════════════════════════════════
#  NEXORA RPC — Configuration Discord Rich Presence
#  Modifiez ce fichier puis tapez "reload" dans le terminal, ou utilisez
#  directement les commandes "setup" et "config" (menu interactif).
# ════════════════════════════════════════════════════════════════

project:
  name: "NEXORA RPC"        # nom affiché partout (logo, fenêtre, activité Discord)
  version: "1.0.0"

discord:
  # ID de l'application (Discord Developer Portal > General Information).
  # C'est un nombre de 17 à 20 chiffres. PAS un token, PAS un mot de passe.
  application_id: "YOUR_APPLICATION_ID"
  auto_connect: true        # se connecter automatiquement au lancement
  reconnect: true           # se reconnecter si Discord redémarre

presence:
  # Un texte vide ("") désactive la ligne correspondante.
  details: "Connect to Nexora"
  state: "Website & Discord — Coming Soon"
  show_elapsed_time: true
  # Reprend le chrono là où il s'était arrêté (sauvegardé dans state.json,
  # à côté de config.yml). Seul le temps passé connecté à Discord est compté.
  resume_elapsed_time: true

  images:
    # Logo de l'activité Discord. Deux possibilités :
    #   - une clé d'image importée dans Developer Portal > Rich Presence > Art Assets
    #   - une URL HTTPS directe vers une image (png/jpg/gif/webp)
    # Vide ("") = pas d'image.
    large: "nexora_logo"
    large_text: "NEXORA RPC"
    small: ""
    small_text: ""

  # Les boutons n'apparaissent que si enabled: true ET url HTTPS valide.
  # Note : Discord ne montre jamais vos propres boutons sur votre profil,
  # seuls les autres utilisateurs les voient.
  buttons:
    website:
      enabled: false
      label: "Website"
      url: ""

    discord:
      enabled: false
      label: "Discord"
      url: ""

terminal:
  title: ""                 # vide = "<nom du projet> TERMINAL"
  logo_text: ""             # texte du logo ASCII, vide = nom du projet
  tagline: "Discord Rich Presence"
  # purple | cyan | magenta | blue | green | sunset | fire | custom
  color: "purple"
  # Utilisés uniquement si color: "custom" (codes hexadécimaux, ex. "#ff6600")
  gradient_from: ""
  gradient_to: ""
  ascii_logo: true
  animations: true
  show_logs: true

settings:
  setup_completed: false    # passe à true après l'assistant de premier lancement
  auto_reload_config: true
  start_minimized: false    # réduit la fenêtre console (conhost uniquement)
  debug: false
`;

const DEFAULTS = YAML.parse(DEFAULT_CONFIG_YAML);

/** Copie indépendante de la configuration par défaut. */
function getDefaultConfig() {
  return YAML.parse(DEFAULT_CONFIG_YAML);
}

const COLORS = COLOR_NAMES;
const IMAGE_KEY_RE = /^[\w.\-]{1,256}$/;
const APP_ID_RE = /^\d{17,20}$/;

// ───────────────────────────── Utilitaires ─────────────────────────────

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, override) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!isPlainObject(override)) return out;
  for (const key of Object.keys(override)) {
    if (isPlainObject(base?.[key]) && isPlainObject(override[key])) {
      out[key] = deepMerge(base[key], override[key]);
    } else if (override[key] !== undefined && override[key] !== null) {
      out[key] = override[key];
    }
  }
  return out;
}

/** Clé d'image Discord (Art Assets) ou URL HTTPS directe. Vide = désactivée (valide). */
function isValidImage(value) {
  const v = String(value ?? '').trim();
  if (!v) return true;
  if (/^https?:\/\//i.test(v)) return isValidHttpsUrl(v) && v.length <= 256;
  return IMAGE_KEY_RE.test(v);
}

function isPlaceholderId(id) {
  return !id || /YOUR_APPLICATION_ID/i.test(String(id));
}

function isValidHttpsUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:' && !!u.hostname && value.trim().length <= 512;
  } catch {
    return false;
  }
}

// ───────────────────────────── Validation ─────────────────────────────

/**
 * Valide une configuration déjà fusionnée avec les valeurs par défaut.
 * @returns {{errors: string[], warnings: string[]}}
 */
function validate(cfg) {
  const errors = [];
  const warnings = [];

  const expectType = (value, type, where) => {
    if (typeof value !== type) {
      errors.push(`${where} : doit être de type ${type === 'string' ? 'texte' : type === 'boolean' ? 'booléen (true/false)' : type} (reçu : ${JSON.stringify(value)}).`);
      return false;
    }
    return true;
  };

  for (const section of ['project', 'discord', 'presence', 'terminal', 'settings']) {
    if (!isPlainObject(cfg[section])) errors.push(`La section "${section}" est invalide.`);
  }
  if (errors.length) return { errors, warnings };

  expectType(cfg.project.name, 'string', 'project.name');
  expectType(cfg.project.version, 'string', 'project.version');

  // Discord
  const appId = String(cfg.discord.application_id ?? '').trim();
  if (isPlaceholderId(appId)) {
    warnings.push('discord.application_id n\'est pas renseigné : copiez l\'Application ID depuis le Discord Developer Portal.');
  } else if (!APP_ID_RE.test(appId)) {
    errors.push(`discord.application_id : "${appId}" n'est pas un ID valide (17 à 20 chiffres attendus, sans espaces ni guillemets internes).`);
  }
  expectType(cfg.discord.auto_connect, 'boolean', 'discord.auto_connect');
  expectType(cfg.discord.reconnect, 'boolean', 'discord.reconnect');

  // Presence
  const p = cfg.presence;
  for (const k of ['details', 'state']) {
    if (expectType(p[k], 'string', `presence.${k}`) && p[k].length > 128) {
      warnings.push(`presence.${k} dépasse 128 caractères : il sera tronqué.`);
    }
  }
  expectType(p.show_elapsed_time, 'boolean', 'presence.show_elapsed_time');
  expectType(p.resume_elapsed_time, 'boolean', 'presence.resume_elapsed_time');

  if (!isPlainObject(p.images)) {
    errors.push('presence.images est invalide.');
  } else {
    for (const k of ['large', 'large_text', 'small', 'small_text']) {
      expectType(p.images[k], 'string', `presence.images.${k}`);
    }
    for (const k of ['large', 'small']) {
      if (typeof p.images[k] === 'string' && !isValidImage(p.images[k])) {
        warnings.push(`presence.images.${k} : "${p.images[k]}" n'est ni une clé d'image valide ni une URL HTTPS (256 car. max) : image ignorée.`);
      }
    }
    if (typeof p.images.small_text === 'string' && p.images.small_text && !p.images.small) {
      warnings.push('presence.images.small_text est défini mais presence.images.small est vide : le texte sera ignoré.');
    }
    if (typeof p.images.large_text === 'string' && p.images.large_text && !p.images.large) {
      warnings.push('presence.images.large_text est défini mais presence.images.large est vide : le texte sera ignoré.');
    }
  }

  if (!isPlainObject(p.buttons)) {
    errors.push('presence.buttons est invalide.');
  } else {
    for (const name of ['website', 'discord']) {
      const b = p.buttons[name];
      if (!isPlainObject(b)) {
        errors.push(`presence.buttons.${name} est invalide.`);
        continue;
      }
      expectType(b.enabled, 'boolean', `presence.buttons.${name}.enabled`);
      expectType(b.label, 'string', `presence.buttons.${name}.label`);
      expectType(b.url, 'string', `presence.buttons.${name}.url`);
      if (b.enabled === true) {
        if (typeof b.label === 'string' && (!b.label.trim() || b.label.length > 32)) {
          warnings.push(`presence.buttons.${name}.label doit contenir de 1 à 32 caractères : bouton ignoré.`);
        }
        if (!isValidHttpsUrl(b.url)) {
          warnings.push(`presence.buttons.${name}.url doit être une URL HTTPS valide (ex. https://exemple.com) : bouton ignoré.`);
        }
      }
    }
  }

  // Terminal
  expectType(cfg.terminal.title, 'string', 'terminal.title');
  if (!COLORS.includes(cfg.terminal.color)) {
    warnings.push(`terminal.color "${cfg.terminal.color}" inconnue (${COLORS.join(', ')}) : "purple" utilisé.`);
  }
  if (cfg.terminal.color === 'custom' && !(normalizeHex(cfg.terminal.gradient_from) && normalizeHex(cfg.terminal.gradient_to))) {
    warnings.push('terminal.color est "custom" mais gradient_from / gradient_to ne sont pas des codes hexadécimaux valides (ex. "#ff6600") : "purple" utilisé.');
  }
  for (const k of ['title', 'logo_text', 'tagline', 'gradient_from', 'gradient_to']) {
    expectType(cfg.terminal[k], 'string', `terminal.${k}`);
  }
  for (const k of ['ascii_logo', 'animations', 'show_logs']) {
    expectType(cfg.terminal[k], 'boolean', `terminal.${k}`);
  }

  // Settings
  for (const k of ['setup_completed', 'auto_reload_config', 'start_minimized', 'debug']) {
    expectType(cfg.settings[k], 'boolean', `settings.${k}`);
  }

  return { errors, warnings };
}

// ───────────────────────────── Chargement ─────────────────────────────

/** Crée le fichier d'exemple s'il n'existe pas. @returns {boolean} true si créé */
function ensureConfigFile(file) {
  if (fs.existsSync(file)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, DEFAULT_CONFIG_YAML, 'utf8');
  return true;
}

/**
 * Parse, fusionne et valide un texte YAML.
 * Ne lève jamais d'exception : renvoie { ok, config, errors, warnings }.
 */
function parseConfigText(rawText) {
  let raw = rawText;
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1); // BOM (Notepad)

  const doc = YAML.parseDocument(raw);
  if (doc.errors.length) {
    const errors = doc.errors.map((e) => {
      const pos = e.linePos?.[0];
      const where = pos ? `ligne ${pos.line}, colonne ${pos.col}` : 'position inconnue';
      return `YAML invalide (${where}) : ${e.message.split('\n')[0]}`;
    });
    return { ok: false, config: null, warnings: [], errors };
  }

  const parsed = doc.toJS() ?? {};
  if (!isPlainObject(parsed)) {
    return { ok: false, config: null, warnings: [], errors: ['Le fichier YAML doit contenir des sections (project, discord, presence…).'] };
  }

  const config = deepMerge(DEFAULTS, parsed);
  if (typeof config.discord.application_id === 'number') {
    // YAML lit les IDs non quotés comme des nombres : on perd de la précision.
    return {
      ok: false,
      config: null,
      warnings: [],
      errors: ['discord.application_id doit être entouré de guillemets : application_id: "123456789012345678".'],
    };
  }
  config.discord.application_id = String(config.discord.application_id ?? '').trim();

  const { errors, warnings } = validate(config);
  return { ok: errors.length === 0, config: errors.length ? null : config, errors, warnings };
}

/** Lit un fichier puis le valide (voir parseConfigText). */
function loadConfig(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { ok: false, config: null, warnings: [], errors: [`Impossible de lire ${file} : ${err.message}`] };
  }
  return parseConfigText(raw);
}

// ───────────────────────────── Surveillance ─────────────────────────────

/**
 * Surveille le fichier (polling : fiable sous Windows même quand
 * l'éditeur remplace le fichier). Retourne une fonction d'arrêt.
 */
function watchConfig(file, onChange, intervalMs = 1000) {
  let last = null;
  try {
    last = fs.statSync(file).mtimeMs;
  } catch {
    /* ignore */
  }
  const listener = (curr) => {
    if (curr.mtimeMs && curr.mtimeMs !== last) {
      last = curr.mtimeMs;
      onChange();
    }
  };
  fs.watchFile(file, { interval: intervalMs, persistent: false }, listener);
  return () => fs.unwatchFile(file, listener);
}

module.exports = {
  DEFAULT_CONFIG_YAML,
  getDefaultConfig,
  COLORS,
  getBaseDir,
  isSea,
  resolveConfigPath,
  ensureConfigFile,
  loadConfig,
  parseConfigText,
  isValidImage,
  IMAGE_KEY_RE,
  validate,
  watchConfig,
  isValidHttpsUrl,
  isPlaceholderId,
  APP_ID_RE,
};
