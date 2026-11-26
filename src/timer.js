'use strict';

/**
 * Chronomètre persistant : cumule le temps pendant lequel le Rich Presence
 * est actif et le sauvegarde dans state.json pour reprendre au prochain lancement.
 * Le temps passé déconnecté (Discord fermé, `disconnect`) n'est pas compté.
 */

const fs = require('node:fs');

class ElapsedTimer {
  /** @param {string|null} file chemin de state.json (null = en mémoire seulement) */
  constructor(file = null) {
    this.file = file;
    this.resume = false;
    this.baseMs = 0;
    this.runningSince = null;
    this._loaded = false;
  }

  /** Active/désactive la reprise. À l'activation, relit le temps sauvegardé (une seule fois). */
  configure(resume) {
    this.resume = !!resume && !!this.file;
    if (this.resume && !this._loaded) {
      this._loaded = true;
      try {
        const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (Number.isFinite(data.elapsedMs) && data.elapsedMs >= 0) this.baseMs = data.elapsedMs;
      } catch {
        /* fichier absent ou illisible : on repart de zéro */
      }
    }
    if (!resume) {
      this.baseMs = 0;
      if (this.running) this.runningSince = Date.now();
      if (this.file) {
        try {
          fs.rmSync(this.file, { force: true });
        } catch {
          /* ignoré */
        }
      }
    }
  }

  get running() {
    return this.runningSince !== null;
  }

  elapsedMs(now = Date.now()) {
    return this.baseMs + (this.running ? now - this.runningSince : 0);
  }

  /** Timestamp de début à envoyer à Discord (affiche le temps cumulé). */
  startTimestamp(now = Date.now()) {
    return now - this.elapsedMs(now);
  }

  start(now = Date.now()) {
    if (!this.running) this.runningSince = now;
  }

  pause(now = Date.now()) {
    if (this.running) {
      this.baseMs += now - this.runningSince;
      this.runningSince = null;
    }
    this.save();
  }

  reset(now = Date.now()) {
    this.baseMs = 0;
    if (this.running) this.runningSince = now;
    this.save();
  }

  save() {
    if (!this.resume || !this.file) return;
    try {
      fs.writeFileSync(
        this.file,
        JSON.stringify({ elapsedMs: Math.round(this.elapsedMs()), savedAt: new Date().toISOString() }),
        'utf8',
      );
    } catch {
      /* dossier en lecture seule : le chrono fonctionne quand même */
    }
  }

  static format(ms) {
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }
}

module.exports = { ElapsedTimer };
