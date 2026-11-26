'use strict';

/**
 * Écriture de config.yml : modifie des valeurs en conservant commentaires et mise en forme.
 * Rien n'est écrit si le résultat ne passe pas la validation.
 */

const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { DEFAULT_CONFIG_YAML, getDefaultConfig, parseConfigText } = require('./config');

function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

/** Vrai si dotted est une clé "feuille" existante du modèle (ex. presence.images.large). */
function isKnownPath(dotted) {
  const v = getPath(getDefaultConfig(), dotted);
  return v !== undefined && (v === null || typeof v !== 'object');
}

/** Convertit un texte saisi en valeur du type attendu pour cette clé. */
function coerceForPath(dotted, raw) {
  const model = getPath(getDefaultConfig(), dotted);
  if (typeof model === 'boolean') {
    if (/^(true|oui|o|yes|y|1|on)$/i.test(raw)) return { ok: true, value: true };
    if (/^(false|non|n|no|0|off)$/i.test(raw)) return { ok: true, value: false };
    return { ok: false, error: `"${raw}" n'est pas un booléen (true/false, oui/non).` };
  }
  return { ok: true, value: raw };
}

function setNodeValue(doc, dotted, value) {
  const keys = dotted.split('.');
  const existing = doc.getIn(keys, true);
  if (YAML.isScalar(existing)) {
    existing.value = value; // conserve le commentaire de fin de ligne
    existing.type = typeof value === 'string' ? 'QUOTE_DOUBLE' : 'PLAIN';
    return;
  }
  const node = doc.createNode(value);
  if (typeof value === 'string') node.type = 'QUOTE_DOUBLE';
  doc.setIn(keys, node);
}

/**
 * Applique { "chemin.pointé": valeur } au fichier (créé depuis le modèle s'il manque).
 * @returns {{ok:boolean, config, errors:string[], warnings:string[]}}
 */
function applyChanges(file, changes) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    raw = DEFAULT_CONFIG_YAML;
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);

  const doc = YAML.parseDocument(raw);
  if (doc.errors.length) {
    return {
      ok: false,
      config: null,
      warnings: [],
      errors: ['config.yml contient une erreur YAML : corrigez-la d\'abord (voir "reload"), puis recommencez.'],
    };
  }
  for (const [dotted, value] of Object.entries(changes)) setNodeValue(doc, dotted, value);

  const text = doc.toString({ lineWidth: 0 });
  const result = parseConfigText(text);
  if (!result.ok) return result;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return result;
}

module.exports = { applyChanges, isKnownPath, coerceForPath, getPath };
