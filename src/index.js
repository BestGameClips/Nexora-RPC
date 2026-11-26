'use strict';

/**
 * NEXORA RPC — Discord Rich Presence
 * Point d'entrée : orchestre configuration, assistant, terminal et connexion Discord.
 */

const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  resolveConfigPath,
  ensureConfigFile,
  loadConfig,
  watchConfig,
  getDefaultConfig,
  isValidHttpsUrl,
  isValidImage,
} = require('./config');
const { applyChanges, isKnownPath, coerceForPath } = require('./configWriter');
const { runWizard, runConfigMenu } = require('./setup');
const { DiscordManager } = require('./discord');
const { Terminal } = require('./terminal');
const { ElapsedTimer } = require('./timer');

const args = process.argv.slice(2);
const configPath = resolveConfigPath();

const term = new Terminal();
let config = getDefaultConfig(); // configuration active (valide, ou valeurs par défaut)
let configValid = false;
let userDisconnected = false;
let shuttingDown = false;
let stopWatching = null;
let reloadTimer = null;
let ignoreWatchUntil = 0;
let saveInterval = null;
let booting = true; // pas de connexion automatique pendant le démarrage / l'assistant

const timer = new ElapsedTimer(path.join(path.dirname(configPath), 'state.json'));
const discord = new DiscordManager(() => config, { timer });

// ───────────────────────────── Utilitaires ─────────────────────────────

function splitArgs(input) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(input))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function featureList(cfg) {
  const p = cfg.presence;
  const button = (key) => {
    const b = p.buttons[key];
    if (!b.enabled) return { label: `Bouton ${b.label || key}`, on: false, note: 'désactivé' };
    if (!isValidHttpsUrl(b.url)) return { label: `Bouton ${b.label || key}`, on: false, note: 'URL HTTPS invalide' };
    return { label: `Bouton ${b.label || key}`, on: true, note: b.url };
  };
  const img = (v) => (v && isValidImage(v) ? (v.length > 40 ? `${v.slice(0, 37)}…` : v) : 'désactivée');
  return [
    { label: 'Rich Presence personnalisable', on: true, note: 'config.yml · "setup" · "config"' },
    { label: 'Logo de l\'activité', on: !!p.images.large && isValidImage(p.images.large), note: img(p.images.large) },
    { label: 'Petite image', on: !!p.images.small && isValidImage(p.images.small), note: img(p.images.small) },
    { label: 'Temps écoulé', on: !!p.show_elapsed_time },
    { label: 'Reprise du chrono', on: !!p.show_elapsed_time && !!p.resume_elapsed_time, note: 'state.json' },
    button('website'),
    button('discord'),
    { label: 'Reconnexion automatique', on: !!cfg.discord.reconnect },
    { label: 'Rechargement à chaud', on: true, note: cfg.settings.auto_reload_config ? 'automatique + "reload"' : '"reload"' },
  ];
}

function showConfigProblems(result) {
  for (const e of result.errors) term.log('error', e);
  for (const w of result.warnings) term.log('warn', w);
}

function minimizeWindow() {
  if (process.platform !== 'win32') return;
  const script =
    "Add-Type -Name W -Namespace N -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern IntPtr GetConsoleWindow(); [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h,int c);'; " +
    '[N.W]::ShowWindow([N.W]::GetConsoleWindow(),6) | Out-Null';
  try {
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore' }).on('error', () => {});
  } catch {
    /* meilleur effort */
  }
}

function openInEditor() {
  const [cmd, cmdArgs] = process.platform === 'win32'
    ? ['notepad.exe', [configPath]]
    : process.platform === 'darwin' ? ['open', ['-t', configPath]] : ['xdg-open', [configPath]];
  try {
    spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => term.log('error', `Impossible d'ouvrir l'éditeur : ouvrez ${configPath} à la main.`)).unref();
    term.log('info', 'config.yml ouvert dans l\'éditeur : enregistrez-le, le rechargement est automatique.');
  } catch {
    term.log('error', `Impossible d'ouvrir l'éditeur : ouvrez ${configPath} à la main.`);
  }
}

// ───────────────────────────── Configuration ─────────────────────────────

function setupWatcher() {
  if (stopWatching) stopWatching();
  stopWatching = null;
  if (!config.settings.auto_reload_config) return;
  stopWatching = watchConfig(configPath, () => {
    if (Date.now() < ignoreWatchUntil) return; // modification faite par l'application elle-même
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      term.log('info', 'config.yml modifié : rechargement automatique…');
      reloadConfig();
    }, 400);
  });
}

async function reloadConfig({ quiet = false } = {}) {
  const result = loadConfig(configPath);
  if (!result.ok) {
    showConfigProblems(result);
    term.log('error', configValid
      ? 'Configuration non rechargée : l\'ancienne configuration reste active.'
      : 'Configuration toujours invalide : corrigez config.yml puis tapez "reload".');
    return false;
  }

  const previous = config;
  config = result.config;
  configValid = true;
  term.applyConfig(config);
  timer.configure(config.presence.resume_elapsed_time);
  for (const w of result.warnings) term.log('warn', w);
  if (!quiet) term.log('success', 'Configuration rechargée.');
  setupWatcher();

  if (discord.wantConnected) {
    await discord.applyConfig(previous, config);
  } else if (!booting && !userDisconnected && config.discord.auto_connect) {
    await discord.connect();
  }
  return true;
}

/** Écrit des changements dans config.yml puis les applique à chaud. */
async function applyAndReload(changes) {
  ignoreWatchUntil = Date.now() + 3000;
  const res = applyChanges(configPath, changes);
  if (!res.ok) return res;
  await reloadConfig({ quiet: true });
  return res;
}

async function interactive(fn) {
  if (!process.stdin.isTTY) {
    term.log('error', 'Cette commande demande un terminal interactif.');
    return;
  }
  term.setInteractive(true);
  try {
    await fn();
  } finally {
    term.setInteractive(false);
  }
}

// ───────────────────────────── Commandes ─────────────────────────────

async function runSetupWizard({ intro }) {
  const out = await runWizard(term.makeUi(), config, { intro });
  if (out.skipped) {
    term.say('  Assistant ignoré. Tapez "setup" ou "config" quand vous voulez.');
    return false;
  }
  const res = await applyAndReload(out.changes);
  if (!res.ok) {
    res.errors.forEach((e) => term.say(`  ✖ ${e}`));
    return false;
  }
  term.say('');
  term.say(term.makeUi().s.ok('  ✔ Configuration enregistrée.'));
  return true;
}

async function configCommand(parts) {
  const sub = (parts[1] || '').toLowerCase();

  if (sub === 'show') {
    term.printConfigSummary(config, configPath);
    if (!configValid) term.log('warn', 'La configuration affichée correspond aux valeurs par défaut (fichier invalide).');
    return;
  }
  if (sub === 'open') {
    openInEditor();
    return;
  }
  if (sub === 'set') {
    const key = parts[2];
    const raw = parts.slice(3).join(' ');
    if (!key || parts.length < 4) {
      term.log('error', 'Usage : config set <clé> <valeur>   ex. config set presence.state "Hello world"');
      return;
    }
    if (!isKnownPath(key)) {
      term.log('error', `Clé inconnue : "${key}". Tapez "config show" ou ouvrez config.yml pour voir les clés.`);
      return;
    }
    const value = coerceForPath(key, raw);
    if (!value.ok) {
      term.log('error', value.error);
      return;
    }
    const res = await applyAndReload({ [key]: value.value });
    if (res.ok) term.log('success', `${key} = ${JSON.stringify(value.value)} (enregistré et appliqué).`);
    else res.errors.forEach((e) => term.log('error', e));
    return;
  }
  if (sub === '' || sub === 'menu' || sub === 'edit') {
    if (!configValid) {
      term.log('error', 'config.yml est invalide : corrigez-le puis tapez "reload".');
      return;
    }
    await interactive(() => runConfigMenu(term.makeUi(), () => config, applyAndReload));
    return;
  }
  term.log('error', 'Usage : config | config show | config set <clé> <valeur> | config open');
}

async function runCommand(input) {
  const parts = splitArgs(input);
  const cmd = (parts[0] ?? '').toLowerCase();
  if (!cmd) return;

  switch (cmd) {
    case 'help':
    case '?':
      term.printHelp();
      break;

    case 'connect':
      if (!configValid) {
        term.log('error', 'config.yml est invalide : corrigez-le puis tapez "reload".');
        break;
      }
      userDisconnected = false;
      await discord.connect();
      break;

    case 'disconnect':
      userDisconnected = true;
      await discord.disconnect();
      break;

    case 'reload':
      await reloadConfig();
      break;

    case 'setup':
      if (!configValid) {
        term.log('error', 'config.yml est invalide : corrigez-le puis tapez "reload".');
        break;
      }
      await interactive(() => runSetupWizard({ intro: false }));
      break;

    case 'config':
      await configCommand(parts);
      break;

    case 'status':
      term.printConnectionBlock({
        state: discord.state,
        detail: discord.detail,
        appId: config.discord.application_id,
        user: discord.user,
        configPath,
      });
      term.printActivity(discord.lastActivity, { elapsed: ElapsedTimer.format(timer.elapsedMs()) });
      break;

    case 'reset':
      timer.reset();
      term.log('success', 'Temps écoulé remis à 00:00:00.');
      await discord.refreshPresence();
      break;

    case 'test': {
      if (!configValid) {
        term.log('error', 'config.yml est invalide : corrigez-le puis tapez "reload".');
        break;
      }
      term.log('info', 'Test en cours…');
      term.printDiagnostics(await discord.runDiagnostics());
      break;
    }

    case 'clear':
    case 'cls':
      term.clear();
      term.write('\n');
      await term.printLogo(false);
      term.write('\n');
      break;

    case 'exit':
    case 'quit':
      await shutdown(0);
      break;

    default:
      term.log('error', `Commande inconnue : "${cmd}". Tapez "help" pour la liste des commandes.`);
  }
}

// ───────────────────────────── Arrêt propre ─────────────────────────────

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (stopWatching) stopWatching();
  clearTimeout(reloadTimer);
  clearInterval(saveInterval);
  setTimeout(() => process.exit(code), 5000); // garde-fou
  try {
    term.setInteractive(false);
    term.print('  \x1b[38;5;244mFermeture de la connexion Discord…\x1b[0m');
    await discord.disconnect({ silent: true });
  } catch {
    /* ignoré */
  }
  timer.pause();
  term.close();
  process.exit(code);
}

// ───────────────────────────── Mode --check ─────────────────────────────

/** Mode non interactif : valide config.yml puis teste Discord. Code retour 0/1. */
async function runCheck() {
  const created = ensureConfigFile(configPath);
  const plain = (s) => process.stdout.write(`${s}\n`);
  plain(`Configuration : ${configPath}${created ? ' (créée)' : ''}`);
  const result = loadConfig(configPath);
  result.errors.forEach((e) => plain(`  ✖ ${e}`));
  result.warnings.forEach((w) => plain(`  ▲ ${w}`));
  if (!result.ok) {
    plain('Résultat : configuration INVALIDE');
    return 1;
  }
  plain('  ✔ Configuration valide');
  config = result.config;
  const steps = await discord.runDiagnostics();
  steps.forEach((s) => plain(`  ${s.ok ? '✔' : '✖'} ${s.label.padEnd(16)}${s.detail}`));
  const ok = steps.every((s) => s.ok);
  plain(`Résultat : ${ok ? 'OK' : 'ÉCHEC'}`);
  return ok ? 0 : 1;
}

// ───────────────────────────── Démarrage ─────────────────────────────

async function main() {
  if (args.includes('--check')) {
    process.exit(await runCheck());
  }

  let created = false;
  try {
    created = ensureConfigFile(configPath);
  } catch (err) {
    term.write(`\n  ✖ Impossible de créer ${configPath} : ${err.message}\n`);
    term.write('  Vérifiez que le dossier est accessible en écriture (évitez "Program Files").\n');
    await term.waitForEnter();
    process.exit(1);
  }

  let result = loadConfig(configPath);
  if (result.ok) {
    config = result.config;
    configValid = true;
  }
  term.applyConfig(config);
  timer.configure(config.presence.resume_elapsed_time);
  saveInterval = setInterval(() => timer.save(), 30000);
  saveInterval.unref();
  if (config.settings.start_minimized) minimizeWindow();

  discord.on('log', ({ level, message }) => term.log(level, message));
  discord.on('state', ({ state }) => {
    term.setTitle({ connected: 'Connecté', connecting: 'Connexion…', waiting: 'En attente de Discord', disconnected: 'Déconnecté' }[state]);
  });

  // ── Premier lancement : assistant de configuration ──
  const needsSetup = configValid && !config.settings.setup_completed && !args.includes('--no-setup') && process.stdin.isTTY;
  if (needsSetup) {
    term.clear();
    term.write('\n');
    await term.printLogo(false);
    term.say('');
    term.openInput(runCommand, () => shutdown(0));
    term.setInteractive(true);
    try {
      await runSetupWizard({ intro: true });
    } finally {
      term.setInteractive(false);
    }
    result = loadConfig(configPath); // avertissements à jour après l'assistant
    term.rl?.setPrompt(term.promptLabel);
  }

  await term.launch(config.project.version, config.presence.details || `Connect to ${config.project.name}`);

  term.printConnectionBlock({
    state: discord.state,
    detail: '',
    appId: config.discord.application_id,
    user: null,
    configPath,
  });
  term.print('');
  term.printFeatures(featureList(config));
  term.print('');
  term.print('  \x1b[38;5;244mTapez "help" pour la liste des commandes, "config" pour tout personnaliser.\x1b[0m');
  term.print('');

  if (term.rl) {
    term.rl.setPrompt(term.promptLabel);
    term.rl.prompt();
  } else {
    term.startPrompt(runCommand, () => shutdown(0));
  }

  if (created && !needsSetup) {
    term.log('success', 'config.yml créé à côté du programme : tapez "setup" pour le personnaliser.');
  }
  showConfigProblems(result);
  if (!result.ok) {
    term.log('error', 'Configuration invalide : corrigez config.yml puis tapez "reload" (aucun redémarrage nécessaire).');
  }
  setupWatcher();

  booting = false;
  if (configValid && config.discord.auto_connect) {
    discord.connect();
  } else if (configValid) {
    term.log('info', 'Connexion automatique désactivée : tapez "connect".');
  }
}

// ───────────────────────────── Garde-fous ─────────────────────────────

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  try {
    process.on(sig, () => shutdown(0));
  } catch {
    /* signal indisponible sur cette plateforme */
  }
}

process.on('uncaughtException', (err) => {
  term.log('error', `Erreur inattendue : ${err?.message ?? err}`);
  if (config.settings.debug && err?.stack) term.log('debug', err.stack);
});
process.on('unhandledRejection', (err) => {
  term.log('error', `Erreur inattendue : ${err?.message ?? err}`);
});

main().catch(async (err) => {
  process.stderr.write(`\n  ✖ Erreur fatale : ${err?.stack ?? err}\n`);
  try {
    await term.waitForEnter();
  } finally {
    process.exit(1);
  }
});
