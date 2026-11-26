'use strict';

/**
 * Compilation : esbuild (bundle CJS) -> Node.js SEA (blob) -> postject (injection)
 *
 * Sous Windows x64, produit dist/NexoraRPC.exe (copie de node.exe + application).
 * Le script est multiplateforme pour pouvoir être testé ailleurs : hors Windows
 * il produit dist/NexoraRPC (binaire natif de la plateforme courante).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const buildDir = path.join(root, 'build');
const distDir = path.join(root, 'dist');
const isWin = process.platform === 'win32';
const outName = isWin ? 'NexoraRPC.exe' : 'NexoraRPC';
const outFile = path.join(distDir, outName);
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

const step = (msg) => console.log(`\n[NEXORA RPC] ${msg}`);
const fail = (msg) => {
  console.error(`\n[ERREUR] ${msg}`);
  process.exit(1);
};

// 1. Vérifications ------------------------------------------------------
step('Vérification de Node.js');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 12)) {
  fail(`Node.js ${process.versions.node} détecté : version 20.12 ou supérieure requise (22 LTS conseillé).`);
}
if (isWin && process.arch !== 'x64') {
  fail(`Node.js ${process.arch} détecté : installez Node.js x64 pour produire un exécutable Windows x64.`);
}
try {
  require('node:sea');
} catch {
  fail('Cette version de Node.js ne contient pas le module SEA. Installez Node.js 22 LTS.');
}
console.log(`  Node ${process.versions.node} (${process.platform}/${process.arch}) — OK`);

fs.rmSync(buildDir, { recursive: true, force: true });
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(distDir, { recursive: true });

// 2. Bundle -------------------------------------------------------------
step('Bundle du code et des dépendances (esbuild)');
const esbuild = require('esbuild');
const bundle = path.join(buildDir, 'bundle.cjs');
esbuild.buildSync({
  entryPoints: [path.join(root, 'src', 'index.js')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
});
console.log(`  ${path.relative(root, bundle)} (${(fs.statSync(bundle).size / 1024).toFixed(0)} Ko)`);

// 3. Blob SEA -----------------------------------------------------------
step('Génération du blob SEA');
const blob = path.join(buildDir, 'sea-prep.blob');
const seaConfig = path.join(buildDir, 'sea-config.json');
fs.writeFileSync(
  seaConfig,
  JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true }, null, 2),
);
execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' });

// 4. Copie du runtime Node + injection ------------------------------------
step(`Création de ${path.relative(root, outFile)}`);
fs.rmSync(outFile, { force: true });
fs.copyFileSync(process.execPath, outFile);
if (!isWin) fs.chmodSync(outFile, 0o755);

if (isWin) {
  try {
    execFileSync('signtool', ['remove', '/s', outFile], { stdio: 'ignore' });
    console.log('  Signature Node.js retirée (signtool)');
  } catch {
    console.log('  signtool absent : signature conservée (sans impact, étape facultative)');
  }
}

const postjectCli = require.resolve('postject/dist/cli.js');
const injectArgs = [postjectCli, outFile, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', FUSE];
if (process.platform === 'darwin') injectArgs.push('--macho-segment-name', 'NODE_SEA');
execFileSync(process.execPath, injectArgs, { stdio: 'inherit' });

step(`Terminé : ${path.relative(root, outFile)} (${(fs.statSync(outFile).size / 1048576).toFixed(0)} Mo)`);
