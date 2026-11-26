'use strict';

/**
 * Module Discord : connexion au RPC local de Discord Desktop (IPC),
 * affichage du Rich Presence, reconnexion automatique, diagnostics.
 *
 * Aucun token, mot de passe ou secret n'est utilisé : seul l'Application ID
 * (public) est nécessaire pour le Rich Presence.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { Client } = require('@xhayper/discord-rpc');
const { isValidHttpsUrl, isPlaceholderId, isValidImage, APP_ID_RE } = require('./config');
const { ElapsedTimer } = require('./timer');

const RETRY_DELAYS_MS = [3000, 5000, 10000, 15000, 30000];
const LOGIN_TIMEOUT_MS = 12000;

// ───────────────────────────── Utilitaires ─────────────────────────────

function clip(value, max) {
  const s = String(value ?? '').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** Discord exige au moins 2 caractères pour les textes. */
function text(value, max = 128) {
  const s = clip(value, max);
  return s.length >= 2 ? s : undefined;
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Traduit une erreur technique en message compréhensible. */
function explainError(err) {
  const msg = String(err?.message ?? err ?? '');
  const code = err?.code;
  if (/could not connect|unable to find|ENOENT|ECONNREFUSED/i.test(msg) || msg === '') {
    return 'Discord Desktop est introuvable. Lancez l\'application Discord (pas la version web) puis réessayez.';
  }
  if (/timed out|timeout|délai/i.test(msg)) {
    return 'Discord ne répond pas (délai dépassé). Vérifiez que Discord est bien démarré et connecté.';
  }
  if (code === 4000 || /invalid client id/i.test(msg)) {
    return 'Discord refuse cet Application ID. Vérifiez-le dans le Developer Portal > General Information.';
  }
  if (/connection ended|closed|EPIPE|ECONNRESET/i.test(msg)) {
    return 'La connexion avec Discord a été interrompue.';
  }
  return msg;
}

// ───────────────────────────── Presence ─────────────────────────────

/**
 * Construit l'objet d'activité à partir de la configuration.
 * Fonction pure (testable) : ne contient que des champs valides pour Discord.
 */
function buildActivity(config, startMs) {
  const p = config.presence;
  const activity = { instance: false };

  const name = text(config.project?.name, 128);
  if (name) activity.name = name;

  const details = text(p.details);
  if (details) activity.details = details;
  const state = text(p.state);
  if (state) activity.state = state;

  if (p.show_elapsed_time && startMs) activity.startTimestamp = startMs;

  const large = isValidImage(p.images.large) ? clip(p.images.large, 256) : '';
  if (large) {
    activity.largeImageKey = large;
    const t = text(p.images.large_text);
    if (t) activity.largeImageText = t;
  }
  const small = isValidImage(p.images.small) ? clip(p.images.small, 256) : '';
  if (small) {
    activity.smallImageKey = small;
    const t = text(p.images.small_text);
    if (t) activity.smallImageText = t;
  }

  const buttons = [];
  for (const key of ['website', 'discord']) {
    const b = p.buttons[key];
    if (b?.enabled === true && isValidHttpsUrl(b.url) && String(b.label ?? '').trim()) {
      buttons.push({ label: clip(b.label, 32), url: b.url.trim() });
    }
  }
  if (buttons.length) activity.buttons = buttons;

  return activity;
}

// ───────────────────────────── Détection IPC ─────────────────────────────

/** Liste les endpoints IPC Discord présents sur la machine. */
function findIpcEndpoints() {
  const found = [];
  try {
    if (process.platform === 'win32') {
      for (const entry of fs.readdirSync('\\\\.\\pipe\\')) {
        if (/^discord-ipc-\d+$/.test(entry)) found.push(`\\\\?\\pipe\\${entry}`);
      }
    } else {
      const dirs = new Set(
        [process.env.XDG_RUNTIME_DIR, process.env.TMPDIR, process.env.TMP, process.env.TEMP, os.tmpdir(), '/tmp']
          .filter(Boolean),
      );
      for (const base of [...dirs]) {
        for (const sub of ['', 'snap.discord', path.join('app', 'com.discordapp.Discord')]) {
          const dir = path.join(base, sub);
          try {
            for (const entry of fs.readdirSync(dir)) {
              if (/^discord-ipc-\d+$/.test(entry)) found.push(path.join(dir, entry));
            }
          } catch {
            /* dossier absent */
          }
        }
      }
    }
  } catch {
    /* ignore */
  }
  return found;
}

// ───────────────────────────── Manager ─────────────────────────────

/**
 * États : 'disconnected' | 'connecting' | 'connected' | 'waiting'
 * Événements : 'state' ({state, detail}), 'log' ({level, message})
 */
class DiscordManager extends EventEmitter {
  /** @param {() => object} getConfig fournit la configuration courante (valide) */
  constructor(getConfig, { retryDelays = RETRY_DELAYS_MS, clientOptions = {}, timer = new ElapsedTimer() } = {}) {
    super();
    this.timer = timer;
    this.clientOptions = clientOptions;
    this.getConfig = getConfig;
    this.retryDelays = retryDelays;
    this.client = null;
    this.state = 'disconnected';
    this.detail = '';
    this.wantConnected = false;
    this.attempting = false;
    this.retryTimer = null;
    this.retryCount = 0;
    this.lastActivity = null;
    this.user = null;
  }

  // ── helpers ──
  _log(level, message) {
    this.emit('log', { level, message });
  }

  _setState(state, detail = '') {
    this.state = state;
    this.detail = detail;
    this.emit('state', { state, detail });
  }

  get isConnected() {
    return this.state === 'connected';
  }

  get applicationId() {
    return this.getConfig().discord.application_id;
  }

  // ── API publique ──

  /** Démarre la connexion (avec reconnexion automatique si activée). */
  async connect() {
    if (this.isConnected) {
      this._log('info', 'Déjà connecté à Discord.');
      return;
    }
    this.wantConnected = true;
    this.retryCount = 0;
    this._clearRetry();
    await this._attempt();
  }

  /** Efface le Rich Presence et ferme la connexion proprement. */
  async disconnect({ silent = false } = {}) {
    this.wantConnected = false;
    this._clearRetry();
    const client = this.client;
    this.client = null;
    this.user = null;
    if (client) await this._closeClient(client, true);
    this.timer.pause();
    this.lastActivity = null;
    this._setState('disconnected', 'Déconnecté manuellement');
    if (!silent) this._log('info', 'Rich Presence effacé et connexion fermée.');
  }

  /** Applique une nouvelle configuration (rechargement à chaud). */
  async applyConfig(previous, current) {
    const idChanged = previous?.discord?.application_id !== current.discord.application_id;
    if (!this.wantConnected) return;
    if (idChanged) {
      this._log('info', 'Application ID modifié : reconnexion…');
      await this.disconnect({ silent: true });
      await this.connect();
    } else if (this.isConnected) {
      await this._pushActivity();
    }
  }

  /** Met à jour le Rich Presence avec la configuration courante. */
  async refreshPresence() {
    if (this.isConnected) await this._pushActivity();
  }

  /** Diagnostics : retourne une liste d'étapes {label, ok, detail}. */
  async runDiagnostics() {
    const steps = [];
    const id = this.applicationId;

    if (isPlaceholderId(id)) {
      steps.push({ label: 'Application ID', ok: false, detail: 'Non renseigné dans config.yml.' });
    } else if (!APP_ID_RE.test(id)) {
      steps.push({ label: 'Application ID', ok: false, detail: `"${id}" n'est pas un ID valide (17 à 20 chiffres).` });
    } else {
      steps.push({ label: 'Application ID', ok: true, detail: id });
    }

    const endpoints = findIpcEndpoints();
    steps.push(
      endpoints.length
        ? { label: 'IPC Discord', ok: true, detail: `${endpoints.length} canal(aux) détecté(s) : ${endpoints[0]}` }
        : { label: 'IPC Discord', ok: false, detail: 'Aucun canal discord-ipc détecté : Discord Desktop n\'est pas lancé.' },
    );

    if (!steps[0].ok) {
      steps.push({ label: 'Handshake RPC', ok: false, detail: 'Ignoré (Application ID invalide).' });
      return steps;
    }
    if (this.isConnected) {
      steps.push({ label: 'Handshake RPC', ok: true, detail: `Déjà connecté${this.user ? ` en tant que ${this.user}` : ''}.` });
      return steps;
    }
    if (!endpoints.length) {
      steps.push({ label: 'Handshake RPC', ok: false, detail: 'Ignoré (Discord introuvable).' });
      return steps;
    }

    const probe = new Client({ clientId: id, ...this.clientOptions });
    probe.on('error', () => {});
    try {
      await withTimeout(probe.login(), 8000, 'Connection timed out');
      probe.transport?.socket?.on('error', () => {});
      steps.push({ label: 'Handshake RPC', ok: true, detail: `Réponse de Discord${probe.user ? ` (${probe.user.username})` : ''}.` });
    } catch (err) {
      steps.push({ label: 'Handshake RPC', ok: false, detail: explainError(err) });
    } finally {
      await this._closeClient(probe, false);
    }
    return steps;
  }

  // ── interne ──

  _clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /**
   * Détection fiable de la fermeture du canal IPC.
   * La librairie RPC ne signale pas toujours qu'un socket fermé par Discord
   * (redémarrage, arrêt) est mort : on écoute donc le socket directement.
   */
  _watchSocket(client) {
    const sock = client.transport?.socket;
    if (!sock) return;
    sock.on('error', (err) => this._log('debug', `Socket IPC : ${err?.message ?? err}`));
    sock.once('close', () => this._onDisconnected(client));
  }

  /** Arrête les minuteurs internes et détruit le socket (évite toute fuite). */
  _hardClose(client) {
    try {
      const t = client.transport;
      clearInterval(t.heartbeatTimer);
      clearTimeout(t.timeoutTimer);
      t.heartbeatTimer = undefined;
      t.timeoutTimer = undefined;
      t.socket?.destroy();
    } catch {
      /* ignoré */
    }
  }

  async _closeClient(client, clearActivity) {
    try {
      if (clearActivity && client.user && client.isConnected) {
        await withTimeout(client.user.clearActivity(), 2000, 'timeout');
      }
    } catch {
      /* Discord déjà fermé : ignoré */
    }
    try {
      await withTimeout(client.destroy(), 2000, 'timeout');
    } catch {
      /* ignoré */
    }
    this._hardClose(client);
  }

  async _attempt() {
    if (this.attempting || !this.wantConnected) return;
    this.attempting = true;

    const cfg = this.getConfig();
    const id = cfg.discord.application_id;

    if (isPlaceholderId(id) || !APP_ID_RE.test(id)) {
      this.attempting = false;
      this.wantConnected = false;
      this._setState('disconnected', 'Application ID invalide');
      this._log('error', isPlaceholderId(id)
        ? 'Application ID manquant : renseignez discord.application_id dans config.yml puis tapez "reload".'
        : `Application ID invalide ("${id}") : 17 à 20 chiffres attendus.`);
      return;
    }

    this._setState('connecting', this.retryCount ? `Tentative ${this.retryCount + 1}` : '');
    const client = new Client({ clientId: id, ...this.clientOptions });
    this.client = client;
    client.on('error', (err) => this._log('debug', `Erreur RPC : ${err?.message ?? err}`));
    client.on('debug', (...d) => this._log('debug', `RPC : ${d.map(String).join(' ')}`));
    client.on('disconnected', () => this._onDisconnected(client));

    try {
      await withTimeout(client.login(), LOGIN_TIMEOUT_MS, 'Connection timed out');
      if (this.client !== client) {
        // déconnecté manuellement pendant la tentative
        await this._closeClient(client, false);
        return;
      }
      if (!client.user) throw new Error('Discord n\'a pas renvoyé d\'utilisateur (RPC indisponible).');
      this._watchSocket(client);
      this.user = client.user.username ?? null;
      this.retryCount = 0;
      this.timer.start();
      this._setState('connected', this.user ? `Connecté en tant que ${this.user}` : 'Connecté');
      this._log('success', `Connecté à Discord${this.user ? ` (${this.user})` : ''}.`);
      await this._pushActivity();
    } catch (err) {
      if (this.client === client) this.client = null;
      await this._closeClient(client, false);
      this._handleFailure(err);
    } finally {
      this.attempting = false;
    }
  }

  _handleFailure(err, { quiet = false } = {}) {
    const reason = explainError(err);
    const cfg = this.getConfig();
    const fatal = err?.code === 4000 || /invalid client id/i.test(String(err?.message));

    if (!this.wantConnected) return;

    if (fatal || !cfg.discord.reconnect) {
      this.wantConnected = false;
      this._setState('disconnected', reason);
      this._log('error', reason);
      return;
    }

    const delay = this.retryDelays[Math.min(this.retryCount, this.retryDelays.length - 1)];
    this.retryCount += 1;
    this._setState('waiting', `Nouvelle tentative dans ${Math.round(delay / 100) / 10}s`);
    const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
    this._log(this.retryCount === 1 && !quiet ? 'warn' : 'debug', `${sentence} Nouvelle tentative dans ${Math.round(delay / 100) / 10}s…`);
    this._clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this._attempt();
    }, delay);
  }

  _onDisconnected(client) {
    this._hardClose(client);
    if (client !== this.client) return; // fermeture volontaire ou déjà traitée
    this.client = null;
    this.user = null;
    this.lastActivity = null;
    this.timer.pause();
    if (!this.wantConnected) {
      this._setState('disconnected', 'Déconnecté');
      return;
    }
    this._log('warn', 'Connexion perdue avec Discord (redémarrage ou fermeture ?).');
    this._setState('waiting', 'Connexion perdue');
    this.retryCount = 0;
    if (this.getConfig().discord.reconnect) {
      this._handleFailure(new Error('Could not connect'), { quiet: true });
    } else {
      this.wantConnected = false;
      this._setState('disconnected', 'Connexion perdue (reconnexion désactivée)');
    }
  }

  async _pushActivity() {
    const client = this.client;
    if (!client?.user) return;
    const activity = buildActivity(this.getConfig(), this.timer.startTimestamp());
    try {
      try {
        await client.user.setActivity(activity);
      } catch (err) {
        if (!activity.name) throw err;
        // Certains clients Discord n'acceptent pas encore le champ "name" : repli sans lui.
        this._log('debug', `setActivity avec "name" refusé (${err?.message}) : nouvel essai sans.`);
        delete activity.name;
        await client.user.setActivity(activity);
      }
      this.lastActivity = activity;
      this._log('success', 'Rich Presence mis à jour.');
    } catch (err) {
      // Une activité refusée ne doit pas casser la connexion : on informe seulement.
      this._log('error', `Rich Presence refusé par Discord : ${explainError(err)}`);
    }
  }
}

module.exports = {
  DiscordManager,
  buildActivity,
  findIpcEndpoints,
  explainError,
};
