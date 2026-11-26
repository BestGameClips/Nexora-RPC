'use strict';

/**
 * Générateur de logo ASCII : transforme n'importe quel texte (A–Z, 0–9, accents,
 * quelques symboles) en grandes lettres. Retourne des lignes de texte brut ;
 * les couleurs sont appliquées par le terminal.
 */

const GLYPHS = {
  A: [' ███ ', '█   █', '█████', '█   █', '█   █'],
  B: ['████ ', '█   █', '████ ', '█   █', '████ '],
  C: [' ████', '█    ', '█    ', '█    ', ' ████'],
  D: ['████ ', '█   █', '█   █', '█   █', '████ '],
  E: ['█████', '█    ', '████ ', '█    ', '█████'],
  F: ['█████', '█    ', '████ ', '█    ', '█    '],
  G: [' ████', '█    ', '█  ██', '█   █', ' ████'],
  H: ['█   █', '█   █', '█████', '█   █', '█   █'],
  I: ['█████', '  █  ', '  █  ', '  █  ', '█████'],
  J: ['  ███', '    █', '    █', '█   █', ' ███ '],
  K: ['█   █', '█  █ ', '███  ', '█  █ ', '█   █'],
  L: ['█    ', '█    ', '█    ', '█    ', '█████'],
  M: ['█   █', '██ ██', '█ █ █', '█   █', '█   █'],
  N: ['█   █', '██  █', '█ █ █', '█  ██', '█   █'],
  O: [' ███ ', '█   █', '█   █', '█   █', ' ███ '],
  P: ['████ ', '█   █', '████ ', '█    ', '█    '],
  Q: [' ███ ', '█   █', '█ █ █', '█  █ ', ' ██ █'],
  R: ['████ ', '█   █', '████ ', '█  █ ', '█   █'],
  S: [' ████', '█    ', ' ███ ', '    █', '████ '],
  T: ['█████', '  █  ', '  █  ', '  █  ', '  █  '],
  U: ['█   █', '█   █', '█   █', '█   █', ' ███ '],
  V: ['█   █', '█   █', '█   █', ' █ █ ', '  █  '],
  W: ['█   █', '█   █', '█ █ █', '██ ██', '█   █'],
  X: ['█   █', ' █ █ ', '  █  ', ' █ █ ', '█   █'],
  Y: ['█   █', ' █ █ ', '  █  ', '  █  ', '  █  '],
  Z: ['█████', '   █ ', '  █  ', ' █   ', '█████'],
  0: [' ███ ', '█  ██', '█ █ █', '██  █', ' ███ '],
  1: ['  █  ', ' ██  ', '  █  ', '  █  ', ' ███ '],
  2: [' ███ ', '█   █', '  ██ ', ' █   ', '█████'],
  3: ['████ ', '    █', ' ███ ', '    █', '████ '],
  4: ['█  █ ', '█  █ ', '█████', '   █ ', '   █ '],
  5: ['█████', '█    ', '████ ', '    █', '████ '],
  6: [' ███ ', '█    ', '████ ', '█   █', ' ███ '],
  7: ['█████', '    █', '   █ ', '  █  ', '  █  '],
  8: [' ███ ', '█   █', ' ███ ', '█   █', ' ███ '],
  9: [' ███ ', '█   █', ' ████', '    █', ' ███ '],
  '-': ['     ', '     ', ' ███ ', '     ', '     '],
  _: ['     ', '     ', '     ', '     ', '█████'],
  '.': ['  ', '  ', '  ', '  ', '██'],
  '!': ['█', '█', '█', ' ', '█'],
  '+': ['     ', '  █  ', '█████', '  █  ', '     '],
  '/': ['    █', '   █ ', '  █  ', ' █   ', '█    '],
  '&': [' ██  ', '█  █ ', ' ██ █', '█  █ ', ' ██ █'],
};

const WORD_GAP = 3;

/** Texte → [{ch, accent}] (accents retirés puis marqués, minuscules → majuscules). */
function decompose(text) {
  const out = [];
  for (const ch of String(text ?? '').normalize('NFD')) {
    if (/[\u0300-\u036f]/.test(ch)) {
      if (out.length && out[out.length - 1].ch !== ' ') out[out.length - 1].accent = true;
      continue;
    }
    if (/\s/.test(ch)) {
      out.push({ ch: ' ' });
      continue;
    }
    const up = ch.toUpperCase();
    if (GLYPHS[up]) out.push({ ch: up });
  }
  return out;
}

function toWords(chars) {
  const words = [];
  let cur = [];
  for (const c of chars) {
    if (c.ch === ' ') {
      if (cur.length) words.push(cur);
      cur = [];
    } else cur.push(c);
  }
  if (cur.length) words.push(cur);
  return words;
}

/** 6 lignes : ligne d'accent + 5 lignes de lettres. */
function wordBlock(word, gap) {
  const sep = ' '.repeat(gap);
  const rows = ['', '', '', '', '', ''];
  word.forEach((c, idx) => {
    const glyph = GLYPHS[c.ch];
    const w = glyph[0].length;
    const left = Math.floor((w - 1) / 2);
    const accent = c.accent ? `${' '.repeat(left)}´${' '.repeat(w - 1 - left)}` : ' '.repeat(w);
    [accent, ...glyph].forEach((part, i) => {
      rows[i] += (idx ? sep : '') + part;
    });
  });
  return { rows, width: rows[1].length };
}

function joinLines(lines) {
  const out = [];
  lines.forEach((blocks, li) => {
    const rows = [0, 1, 2, 3, 4, 5].map((i) => blocks.map((b) => b.rows[i]).join(' '.repeat(WORD_GAP)));
    if (!rows[0].trim()) rows.shift(); // pas d'accent sur cette ligne : on économise une ligne
    if (li) out.push('');
    out.push(...rows.map((r) => r.trimEnd()));
  });
  return out;
}

/**
 * @param {string} text  texte du logo
 * @param {number} cols  largeur du terminal
 * @returns {string[]|null} lignes, ou null si impossible (texte vide / mot trop large)
 */
function renderLogo(text, cols = 80) {
  const words = toWords(decompose(text));
  if (!words.length) return null;
  const maxW = Math.max(12, cols - 4);

  for (const gap of [2, 1]) {
    const blocks = words.map((w) => wordBlock(w, gap));
    const total = blocks.reduce((s, b) => s + b.width, 0) + WORD_GAP * (blocks.length - 1);
    if (total <= maxW) return joinLines([blocks]);
  }

  // Retour à la ligne mot par mot
  const blocks = words.map((w) => wordBlock(w, 1));
  if (blocks.some((b) => b.width > maxW)) return null;
  const lines = [];
  let cur = [];
  let curW = 0;
  for (const b of blocks) {
    const add = cur.length ? WORD_GAP + b.width : b.width;
    if (curW + add > maxW) {
      lines.push(cur);
      cur = [b];
      curW = b.width;
    } else {
      cur.push(b);
      curW += add;
    }
  }
  if (cur.length) lines.push(cur);
  return joinLines(lines);
}

module.exports = { renderLogo, decompose, GLYPHS };
