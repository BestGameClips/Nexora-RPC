'use strict';

/**
 * Module terminal NEXORA : couleurs truecolor (dégradé personnalisable),
 * logo ASCII généré depuis le nom du projet, saisie interactive.
 * Compatible Windows Terminal, PowerShell et conhost (Windows 10 1703+).
 */

const readline = require('node:readline');
const { renderLogo } = require('./logo');
const { PRESETS, resolveGradient, toRgb, mix, fgRgb } = require('./theme');

const ESC = '\x1b[';
const RESET = `${ESC}0m`;
const BOLD = `${ESC}1m`;
const fg = (n) => `${ESC}38;5;${n}m`;

const C = {
  green: fg(78),
  yellow: fg(221),
  red: fg(203),
  gray: fg(244),
  white: fg(255),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LEVELS = {
  info: { icon: '●', accent: true },
  success: { icon: '✔', color: C.green },
  warn: { icon: '▲', color: C.yellow },
  error: { icon: '✖', color: C.red },
  debug: { icon: '·', color: C.gray },
};

const COMMANDS = {
  help: 'Affiche cette aide',
  connect: 'Se connecte à Discord et affiche le Rich Presence',
  disconnect: 'Efface le Rich Presence et ferme la connexion',
  setup: 'Relance l\'assistant de configuration (nom, couleurs, logo…)',
  config: 'Menu de configuration interactif  (config show | set <clé> <valeur> | open)',
  reload: 'Recharge config.yml sans redémarrer',
  status: 'Affiche l\'état de la connexion et de la présence',
  test: 'Teste la configuration et la connexion à Discord',
  reset: 'Remet le temps écoulé à 00:00:00',
  clear: 'Efface l\'écran et réaffiche le logo',
  exit: 'Déconnecte proprement et quitte',
};

class Terminal {
  constructor() {
    this.opts = {
      title: '', logo_text: '', tagline: 'Discord Rich Presence', color: 'purple',
      gradient_from: '', gradient_to: '', ascii_logo: true, animations: true, show_logs: true,
    };
    this.projectName = 'NEXORA RPC';
    this.debug = false;
    this.rl = null;
    this.out = process.stdout;
    this.interactive = false;
    this.pending = [];
    this.titleSuffix = '';
  }

  // ───────────────────────── Thème ─────────────────────────

  get gradient() {
    const [a, b] = resolveGradient(this.opts);
    return [toRgb(a), toRgb(b)];
  }

  get primary() {
    return fgRgb(this.gradient[0]);
  }

  get accent() {
    return fgRgb(this.gradient[1]);
  }

  get logoText() {
    return this.opts.logo_text || this.projectName;
  }

  get cols() {
    return this.out.columns || 80;
  }

  /** Applique la configuration complète (terminal + nom du projet). */
  applyConfig(cfg) {
    this.opts = { ...this.opts, ...cfg.terminal };
    this.projectName = cfg.project.name;
    this.debug = !!cfg.settings.debug;
    this.setTitle();
  }

  setTitle(suffix) {
    if (suffix !== undefined) this.titleSuffix = suffix;
    const base = this.opts.title || `${this.projectName} TERMINAL`;
    const title = this.titleSuffix ? `${base} — ${this.titleSuffix}` : base;
    process.title = title;
    this.out.write(`\x1b]0;${title}\x07`);
  }

  get promptLabel() {
    const slug = (this.projectName.split(/\s+/)[0] || 'nexora').toLowerCase().slice(0, 14);
    return `${this.primary}${BOLD}${slug}${RESET}${this.accent} ›${RESET} `;
  }

  // ───────────────────────── Sortie ─────────────────────────

  write(s = '') {
    this.out.write(s);
  }

  /** Ligne simple, sans gestion du prompt (assistant, menus). */
  say(line = '') {
    this.out.write(`${line}\n`);
  }

  /** Affiche une ligne en préservant la ligne de saisie. */
  print(line = '') {
    if (this.interactive) {
      this.say(line);
      return;
    }
    if (this.rl) {
      readline.cursorTo(this.out, 0);
      readline.clearLine(this.out, 0);
    }
    this.out.write(`${line}\n`);
    if (this.rl) this.rl.prompt(true);
  }

  log(level, message) {
    if (this.interactive) {
      this.pending.push([level, message]); // affiché à la fin de l'assistant
      return;
    }
    if (level === 'debug' && !this.debug) return;
    if (!this.opts.show_logs && (level === 'info' || level === 'success' || level === 'debug')) return;
    const l = LEVELS[level] ?? LEVELS.info;
    const color = l.accent ? this.accent : l.color;
    const t = new Date().toTimeString().slice(0, 8);
    this.print(`${C.gray}${t}${RESET} ${color}${l.icon}${RESET} ${level === 'error' ? C.red : ''}${message}${RESET}`);
  }

  /** Pendant un assistant/menu : les logs sont mis en attente. */
  setInteractive(on) {
    this.interactive = on;
    if (!on) {
      const queued = this.pending;
      this.pending = [];
      for (const [level, message] of queued) this.log(level, message);
    }
  }

  clear() {
    this.out.write(`${ESC}2J${ESC}3J${ESC}H`);
  }

  hideCursor() {
    if (this.out.isTTY) this.out.write(`${ESC}?25l`);
  }

  showCursor() {
    if (this.out.isTTY) this.out.write(`${ESC}?25h`);
  }

  // ───────────────────────── Logo ─────────────────────────

  colorize(lines, [from, to]) {
    const width = Math.max(1, ...lines.map((l) => l.length));
    const rows = Math.max(1, lines.length - 1);
    return lines.map((line, row) => {
      let out = '  ';
      for (let x = 0; x < line.length; x++) {
        const ch = line[x];
        if (ch === ' ') {
          out += ch;
          continue;
        }
        const t = Math.min(1, (x / Math.max(1, width - 1)) * 0.65 + (row / rows) * 0.35);
        out += `${fgRgb(mix(from, to, t))}${ch}`;
      }
      return `${out}${RESET}`;
    });
  }

  logoLinesFor(text, gradient) {
    const art = renderLogo(text, this.cols);
    if (!art) {
      // Texte trop large ou sans caractère dessinable : titre simple.
      return this.colorize([String(text || this.projectName).toUpperCase()], gradient).map((l) => `${BOLD}${l}`);
    }
    return this.colorize(art, gradient);
  }

  logoLines() {
    const lines = this.logoLinesFor(this.logoText, this.gradient);
    lines.push(`  ${C.gray}${'─'.repeat(Math.min(this.cols - 4, 54))}${RESET}`);
    return lines;
  }

  async printLogo(animated) {
    if (!this.opts.ascii_logo) {
      this.say(`  ${this.primary}${BOLD}${this.projectName}${RESET}`);
      return;
    }
    for (const line of this.logoLines()) {
      this.out.write(`${line}\n`);
      if (animated) await sleep(70);
    }
  }

  /** Aperçu du logo avec des options provisoires (assistant). */
  previewLogo({ text, color, gradient_from: from, gradient_to: to }) {
    const [a, b] = resolveGradient({ color, gradient_from: from, gradient_to: to });
    this.say('');
    for (const l of this.logoLinesFor(text, [toRgb(a), toRgb(b)])) this.say(l);
    this.say('');
  }

  swatch(a, b) {
    let s = '';
    for (let i = 0; i < 10; i++) s += `${fgRgb(mix(toRgb(a), toRgb(b), i / 9))}█`;
    return `${s}${RESET}`;
  }

  /** Animation de lancement : logo, barre de chargement, texte de connexion. */
  async launch(version, details) {
    const animated = this.opts.animations && this.out.isTTY;
    this.clear();
    this.setTitle();
    this.out.write('\n');
    if (animated) this.hideCursor();
    try {
      await this.printLogo(animated);
      const tag = this.opts.tagline ? `${this.opts.tagline} · ` : '';
      this.out.write(`  ${C.gray}${tag}v${version}${RESET}\n\n`);

      if (animated) {
        const width = 30;
        for (let i = 0; i <= width; i++) {
          const pct = Math.round((i / width) * 100);
          const bar = `${this.primary}${'█'.repeat(i)}${C.gray}${'░'.repeat(width - i)}${RESET}`;
          this.out.write(`\r  ${bar} ${this.accent}${String(pct).padStart(3)}%${RESET}  ${C.gray}Initialisation${RESET}   `);
          await sleep(22);
        }
        this.out.write(`\r${' '.repeat(70)}\r`);

        const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
        for (let i = 0; i <= details.length; i++) {
          this.out.write(`\r  ${this.accent}${frames[i % frames.length]}${RESET} ${this.primary}${BOLD}${details.slice(0, i)}${RESET}   `);
          await sleep(35);
        }
        await sleep(250);
        this.out.write(`\r  ${C.green}✔${RESET} ${this.primary}${BOLD}${details}${RESET}   \n\n`);
      } else {
        this.out.write(`  ${C.green}✔${RESET} ${this.primary}${BOLD}${details}${RESET}\n\n`);
      }
    } finally {
      if (animated) this.showCursor();
    }
  }

  // ───────────────────────── Vues ─────────────────────────

  stateView(state) {
    switch (state) {
      case 'connected': return `${C.green}● Connecté${RESET}`;
      case 'connecting': return `${C.yellow}◌ Connexion en cours…${RESET}`;
      case 'waiting': return `${C.yellow}◌ En attente de Discord${RESET}`;
      default: return `${C.red}○ Déconnecté${RESET}`;
    }
  }

  printConnectionBlock({ state, detail, appId, user, configPath }) {
    const label = (s) => `${C.gray}${s.padEnd(16)}${RESET}`;
    this.print(`  ${label('Discord')}${this.stateView(state)}${detail ? ` ${C.gray}— ${detail}${RESET}` : ''}`);
    this.print(`  ${label('Application ID')}${C.white}${appId || '—'}${RESET}`);
    if (user) this.print(`  ${label('Compte')}${C.white}${user}${RESET}`);
    if (configPath) this.print(`  ${label('Configuration')}${C.white}${configPath}${RESET}`);
  }

  printFeatures(features) {
    this.print(`  ${this.primary}${BOLD}Fonctionnalités${RESET}`);
    for (const f of features) {
      const mark = f.on ? `${C.green}✔${RESET}` : `${C.gray}✖${RESET}`;
      const note = f.note ? ` ${C.gray}(${f.note})${RESET}` : '';
      this.print(`   ${mark} ${f.on ? '' : C.gray}${f.label}${RESET}${note}`);
    }
  }

  printHelp() {
    this.print(`  ${this.primary}${BOLD}Commandes${RESET}`);
    for (const [name, desc] of Object.entries(COMMANDS)) {
      this.print(`   ${this.accent}${name.padEnd(12)}${RESET}${desc}`);
    }
  }

  printConfigSummary(cfg, file) {
    const on = (b) => (b ? `${C.green}oui${RESET}` : `${C.gray}non${RESET}`);
    const val = (v) => (v ? `${C.white}${v}${RESET}` : `${C.gray}(vide)${RESET}`);
    const p = cfg.presence;
    const t = cfg.terminal;
    const [ga, gb] = resolveGradient(t);
    this.print(`  ${this.primary}${BOLD}Configuration chargée${RESET}  ${C.gray}${file}${RESET}`);
    this.print(`   ${C.gray}Projet            ${RESET}${val(cfg.project.name)} ${C.gray}v${cfg.project.version}${RESET}`);
    this.print(`   ${C.gray}Logo ASCII        ${RESET}${on(t.ascii_logo)} ${C.gray}« ${t.logo_text || cfg.project.name} »${RESET}`);
    this.print(`   ${C.gray}Couleurs          ${RESET}${this.swatch(ga, gb)} ${C.gray}${t.color}${RESET}`);
    this.print(`   ${C.gray}Application ID    ${RESET}${val(cfg.discord.application_id)}`);
    this.print(`   ${C.gray}Connexion auto    ${RESET}${on(cfg.discord.auto_connect)}   ${C.gray}Reconnexion  ${RESET}${on(cfg.discord.reconnect)}`);
    this.print(`   ${C.gray}Details           ${RESET}${val(p.details)}`);
    this.print(`   ${C.gray}State             ${RESET}${val(p.state)}`);
    this.print(`   ${C.gray}Temps écoulé      ${RESET}${on(p.show_elapsed_time)}   ${C.gray}Reprise  ${RESET}${on(p.resume_elapsed_time)}`);
    this.print(`   ${C.gray}Grande image      ${RESET}${val(p.images.large)} ${p.images.large_text ? `${C.gray}« ${p.images.large_text} »${RESET}` : ''}`);
    this.print(`   ${C.gray}Petite image      ${RESET}${val(p.images.small)} ${p.images.small_text ? `${C.gray}« ${p.images.small_text} »${RESET}` : ''}`);
    for (const key of ['website', 'discord']) {
      const b = p.buttons[key];
      this.print(`   ${C.gray}Bouton ${key.padEnd(10)}${RESET}${on(b.enabled)} ${b.enabled ? `${C.white}${b.label}${RESET} ${C.gray}${b.url || '(pas d\'URL)'}${RESET}` : ''}`);
    }
  }

  printActivity(activity, extra = {}) {
    if (!activity) {
      this.print(`  ${C.gray}Aucun Rich Presence actif.${RESET}`);
      return;
    }
    this.print(`  ${this.primary}${BOLD}Rich Presence actif${RESET}`);
    const row = (k, v) => v && this.print(`   ${C.gray}${k.padEnd(14)}${RESET}${C.white}${v}${RESET}`);
    row('Nom', activity.name);
    row('Details', activity.details);
    row('State', activity.state);
    row('Grande image', activity.largeImageKey);
    row('Petite image', activity.smallImageKey);
    row('Temps écoulé', activity.startTimestamp ? 'activé' : '');
    row('Chrono', extra.elapsed);
    (activity.buttons ?? []).forEach((b, i) => row(`Bouton ${i + 1}`, `${b.label} → ${b.url}`));
  }

  printDiagnostics(steps) {
    this.print(`  ${this.primary}${BOLD}Tests de connexion${RESET}`);
    for (const s of steps) {
      const mark = s.ok ? `${C.green}✔${RESET}` : `${C.red}✖${RESET}`;
      this.print(`   ${mark} ${s.label.padEnd(16)}${C.gray}${s.detail}${RESET}`);
    }
  }

  // ───────────────────────── Saisie ─────────────────────────

  /** Crée l'interface de saisie sans afficher le prompt. */
  openInput(onLine, onClose) {
    this.rl = readline.createInterface({
      input: process.stdin,
      output: this.out,
      prompt: this.promptLabel,
      completer: (line) => {
        const names = Object.keys(COMMANDS);
        const hits = names.filter((n) => n.startsWith(line.trim().toLowerCase()));
        return [hits.length ? hits : names, line];
      },
    });
    this.rl.on('line', (line) => {
      Promise.resolve(onLine(line.trim()))
        .catch((err) => this.log('error', `Erreur inattendue : ${err?.message ?? err}`))
        .finally(() => {
          this.rl?.setPrompt(this.promptLabel);
          this.rl?.prompt();
        });
    });
    this.rl.on('close', onClose);
    this.rl.on('SIGINT', onClose);
  }

  startPrompt(onLine, onClose) {
    this.openInput(onLine, onClose);
    this.rl.prompt();
  }

  /** Pose une question (réponse brute). */
  ask(question) {
    return new Promise((resolve) => {
      if (!this.rl) return resolve('');
      this.rl.question(question, (answer) => resolve(answer));
      return undefined;
    });
  }

  /** Objet passé à l'assistant (isole la présentation de la logique). */
  makeUi() {
    return {
      s: {
        title: (t) => `${this.primary}${BOLD}${t}${RESET}`,
        dim: (t) => `${C.gray}${t}${RESET}`,
        ok: (t) => `${C.green}${t}${RESET}`,
        err: (t) => `${C.red}${t}${RESET}`,
        key: (t) => `${this.accent}${t}${RESET}`,
      },
      ask: (q) => this.ask(q),
      say: (l) => this.say(l),
      swatch: (a, b) => this.swatch(a, b),
      previewLogo: (o) => this.previewLogo(o),
      presets: PRESETS,
    };
  }

  async waitForEnter(message = 'Appuyez sur Entrée pour quitter…') {
    this.out.write(`\n  ${C.gray}${message}${RESET}`);
    if (this.rl) this.rl.close();
    await new Promise((resolve) => {
      process.stdin.resume();
      process.stdin.once('data', resolve);
    });
  }

  close() {
    this.showCursor();
    if (this.rl) {
      const rl = this.rl;
      this.rl = null;
      rl.close();
    }
  }
}

module.exports = { Terminal, COMMANDS };
