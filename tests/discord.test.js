'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { getDefaultConfig } = require('../src/config');
const { DiscordManager, buildActivity, explainError } = require('../src/discord');

const APP_ID = '123456789012345678';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(25);
  }
  throw new Error('condition non atteinte à temps');
}

// ───────────────────── buildActivity (pur) ─────────────────────

test('activité par défaut : textes, grande image, temps écoulé, aucun bouton', () => {
  const a = buildActivity(getDefaultConfig(), 1700000000000);
  assert.equal(a.name, 'NEXORA RPC');
  assert.equal(a.details, 'Connect to Nexora');
  assert.equal(a.state, 'Website & Discord — Coming Soon');
  assert.equal(a.largeImageKey, 'nexora_logo');
  assert.equal(a.largeImageText, 'NEXORA RPC');
  assert.equal(a.startTimestamp, 1700000000000);
  assert.equal(a.smallImageKey, undefined);
  assert.equal(a.buttons, undefined);
});

test('boutons : uniquement si activés ET URL HTTPS valide', () => {
  const cfg = getDefaultConfig();
  cfg.presence.buttons.website = { enabled: true, label: 'Website', url: 'https://exemple.com' };
  cfg.presence.buttons.discord = { enabled: true, label: 'Discord', url: 'http://pas-https.com' };
  let a = buildActivity(cfg, 1);
  assert.deepEqual(a.buttons, [{ label: 'Website', url: 'https://exemple.com' }]);

  cfg.presence.buttons.discord = { enabled: true, label: 'Discord', url: 'https://discord.gg/xyz' };
  a = buildActivity(cfg, 1);
  assert.equal(a.buttons.length, 2);

  cfg.presence.buttons.website.enabled = false;
  a = buildActivity(cfg, 1);
  assert.deepEqual(a.buttons.map((b) => b.label), ['Discord']);
});

test('options désactivées : temps écoulé, textes vides, petite image', () => {
  const cfg = getDefaultConfig();
  cfg.presence.show_elapsed_time = false;
  cfg.presence.details = '';
  cfg.presence.images.small = 'mini';
  cfg.presence.images.small_text = 'Mini';
  const a = buildActivity(cfg, 1);
  assert.equal(a.startTimestamp, undefined);
  assert.equal(a.details, undefined);
  assert.equal(a.smallImageKey, 'mini');
  assert.equal(a.smallImageText, 'Mini');
});

test('textes tronqués à 128 caractères', () => {
  const cfg = getDefaultConfig();
  cfg.presence.state = 'x'.repeat(300);
  assert.equal(buildActivity(cfg, 1).state.length, 128);
});

test('explainError : messages compréhensibles', () => {
  assert.match(explainError(new Error('Could not connect')), /Discord Desktop/);
  assert.match(explainError(undefined), /Discord Desktop/);
  assert.match(explainError(new Error('Connection timed out')), /ne répond pas/);
  assert.match(explainError(Object.assign(new Error('x'), { code: 4000 })), /Application ID/);
});

// ───────────────────── Faux Discord (IPC) ─────────────────────

/** Chemin IPC unique (named pipe sous Windows, socket Unix ailleurs) : n'interfère jamais avec le vrai Discord. */
function testIpc() {
  const id = `nexora-test-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const file = process.platform === 'win32'
    ? `\\\\.\\pipe\\${id}`
    : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-ipc-')), id);
  const clientOptions = {
    transport: { type: 'ipc', pathList: [{ platform: [process.platform], format: () => file }] },
  };
  return { file, clientOptions };
}

function startMockDiscord(file) {
  const received = [];
  const sockets = new Set();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.on('error', () => {});
    let buf = Buffer.alloc(0);
    const send = (op, obj) => {
      const j = Buffer.from(JSON.stringify(obj));
      const h = Buffer.alloc(8);
      h.writeInt32LE(op, 0);
      h.writeInt32LE(j.length, 4);
      s.write(Buffer.concat([h, j]));
    };
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const op = buf.readInt32LE(0);
        const len = buf.readInt32LE(4);
        if (buf.length < 8 + len) break;
        const msg = JSON.parse(buf.subarray(8, 8 + len).toString());
        buf = buf.subarray(8 + len);
        if (op === 0) {
          received.push({ handshake: msg });
          send(1, {
            cmd: 'DISPATCH',
            evt: 'READY',
            data: { v: 1, config: { cdn_host: 'cdn.discordapp.com' }, user: { id: '1', username: 'testeur', discriminator: '0', avatar: null } },
          });
        } else if (op === 1 && msg.cmd === 'SET_ACTIVITY') {
          received.push({ activity: msg.args.activity ?? null });
          send(1, { cmd: 'SET_ACTIVITY', evt: null, nonce: msg.nonce, data: msg.args.activity ?? {} });
        } else if (op === 3) {
          send(4, msg);
        }
      }
    });
  });
  if (process.platform !== 'win32') fs.rmSync(file, { force: true });
  return new Promise((resolve) => {
    server.listen(file, () =>
      resolve({
        received,
        stop: () =>
          new Promise((done) => {
            for (const s of sockets) s.destroy();
            server.close(() => done());
          }),
      }),
    );
  });
}

test('intégration : connexion, Rich Presence, reconnexion après redémarrage, déconnexion propre', async (t) => {
  const ipc = testIpc();
  const cfg = getDefaultConfig();
  cfg.discord.application_id = APP_ID;
  cfg.presence.buttons.website = { enabled: true, label: 'Website', url: 'https://exemple.com' };

  let mock = await startMockDiscord(ipc.file);
  const mgr = new DiscordManager(() => cfg, { retryDelays: [150], clientOptions: ipc.clientOptions });
  mgr.on('log', () => {});
  t.after(async () => {
    await mgr.disconnect({ silent: true });
    await mock.stop();
  });

  // 1. connexion + activité
  await mgr.connect();
  await until(() => mock.received.some((m) => m.activity));
  assert.equal(mgr.state, 'connected');
  assert.equal(mgr.user, 'testeur');
  assert.equal(mock.received[0].handshake.client_id, APP_ID);
  const first = mock.received.find((m) => m.activity).activity;
  assert.equal(first.details, 'Connect to Nexora');
  assert.equal(first.state, 'Website & Discord — Coming Soon');
  assert.equal(first.assets.large_image, 'nexora_logo');
  assert.equal(first.assets.large_text, 'NEXORA RPC');
  assert.ok(first.timestamps.start > 0);
  assert.deepEqual(first.buttons, [{ label: 'Website', url: 'https://exemple.com' }]);

  // 2. redémarrage de Discord -> reconnexion automatique
  await mock.stop();
  await until(() => mgr.state !== 'connected');
  mock = await startMockDiscord(ipc.file);
  await until(() => mgr.state === 'connected', 6000);
  await until(() => mock.received.some((m) => m.activity));

  // 3. rechargement à chaud : nouveau texte envoyé sans reconnexion
  const prev = JSON.parse(JSON.stringify(cfg));
  cfg.presence.state = 'Nouveau texte';
  await mgr.applyConfig(prev, cfg);
  await until(() => mock.received.some((m) => m.activity?.state === 'Nouveau texte'));

  // 4. déconnexion : le Rich Presence est effacé, plus de reconnexion
  await mgr.disconnect();
  assert.equal(mgr.state, 'disconnected');
  assert.equal(mock.received.at(-1).activity, null);
  await sleep(400);
  assert.equal(mgr.state, 'disconnected');
});

test('Discord absent : attente + reconnexion automatique dès qu\'il apparaît', async (t) => {
  const ipc = testIpc();
  const cfg = getDefaultConfig();
  cfg.discord.application_id = APP_ID;
  const logs = [];
  const mgr = new DiscordManager(() => cfg, { retryDelays: [100], clientOptions: ipc.clientOptions });
  mgr.on('log', (l) => logs.push(l));
  let mock;
  t.after(async () => {
    await mgr.disconnect({ silent: true });
    if (mock) await mock.stop();
  });

  await mgr.connect();
  assert.equal(mgr.state, 'waiting');
  assert.ok(
    logs.some((l) => l.level === 'warn'),
    `un avertissement était attendu, logs reçus : ${JSON.stringify(logs)}`,
  );

  mock = await startMockDiscord(ipc.file);
  await until(() => mgr.state === 'connected', 5000);
});

test('Application ID manquant : erreur claire, aucune tentative', async () => {
  const cfg = getDefaultConfig(); // YOUR_APPLICATION_ID
  const logs = [];
  const mgr = new DiscordManager(() => cfg);
  mgr.on('log', (l) => logs.push(l));
  await mgr.connect();
  assert.equal(mgr.state, 'disconnected');
  assert.ok(logs.some((l) => l.level === 'error' && /Application ID/.test(l.message)));
});
