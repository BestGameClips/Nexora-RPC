'use strict';

/** Thèmes de couleurs (dégradés) et utilitaires couleur, sans dépendance. */

const PRESETS = {
  purple: { label: 'Violet → Cyan', from: '#8b5cf6', to: '#22d3ee' },
  cyan: { label: 'Cyan → Violet', from: '#22d3ee', to: '#a78bfa' },
  magenta: { label: 'Rose → Cyan', from: '#ec4899', to: '#22d3ee' },
  blue: { label: 'Bleu → Turquoise', from: '#3b82f6', to: '#2dd4bf' },
  green: { label: 'Vert → Lime', from: '#22c55e', to: '#bef264' },
  sunset: { label: 'Orange → Rose', from: '#f97316', to: '#ec4899' },
  fire: { label: 'Rouge → Jaune', from: '#ef4444', to: '#facc15' },
};

const COLOR_NAMES = [...Object.keys(PRESETS), 'custom'];
const HEX_RE = /^#?[0-9a-fA-F]{6}$/;

/** "8b5cf6" ou "#8B5CF6" → "#8b5cf6" (null si invalide). */
function normalizeHex(value) {
  const h = String(value ?? '').trim();
  if (!HEX_RE.test(h)) return null;
  return (h[0] === '#' ? h : `#${h}`).toLowerCase();
}

/** Renvoie [départ, arrivée] en hex selon la configuration du terminal. */
function resolveGradient({ color, gradient_from: from, gradient_to: to } = {}) {
  if (color === 'custom') {
    const a = normalizeHex(from);
    const b = normalizeHex(to);
    if (a && b) return [a, b];
  }
  const p = PRESETS[color] ?? PRESETS.purple;
  return [p.from, p.to];
}

const toRgb = (hex) => {
  const h = normalizeHex(hex).slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const fgRgb = ([r, g, b]) => `\x1b[38;2;${r};${g};${b}m`;

module.exports = { PRESETS, COLOR_NAMES, HEX_RE, normalizeHex, resolveGradient, toRgb, mix, fgRgb };
