'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  maskSecret,
  isSnowflake,
  normalizeBaseUrl,
  estimateCostUsd,
  getInviteUrl,
  loadConfig,
  hasActiveAiKey,
  toPublicConfig,
} = require('../lib/config');
const { createApp, formatMsg, isChannelInFocus } = require('../server');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'botdesk-test-'));
}

test('maskSecret redacts tokens without leaking full value', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('abc'), '••••••');
  assert.equal(maskSecret('sk-1234567890abcd'), '••••abcd');
});

test('isSnowflake accepts valid Discord IDs and rejects invalid input', () => {
  assert.equal(isSnowflake('123456789012345678'), true);
  assert.equal(isSnowflake('12345678901234567890'), true);
  assert.equal(isSnowflake('12345'), false);
  assert.equal(isSnowflake('../etc/passwd'), false);
  assert.equal(isSnowflake('12345678901234567a'), false);
});

test('normalizeBaseUrl allows http/https and rejects unsafe protocols', () => {
  assert.equal(normalizeBaseUrl('http://127.0.0.1:11434/v1/'), 'http://127.0.0.1:11434/v1');
  assert.equal(normalizeBaseUrl('https://api.openai.com/v1///'), 'https://api.openai.com/v1');
  assert.throws(() => normalizeBaseUrl('file:///etc/passwd'));
  assert.throws(() => normalizeBaseUrl('http://169.254.169.254/latest/meta-data/'));
});

test('hasActiveAiKey allows keyless localhost OpenAI-compatible endpoints', () => {
  assert.equal(
    hasActiveAiKey({ aiProvider: 'openai', openaiApiKey: '', openaiBaseUrl: 'http://127.0.0.1:11434/v1' }),
    true
  );
  assert.equal(
    hasActiveAiKey({ aiProvider: 'openai', openaiApiKey: '', openaiBaseUrl: 'https://api.openai.com/v1' }),
    false
  );
  assert.equal(
    hasActiveAiKey({ aiProvider: 'gemini', geminiApiKey: '' }),
    false
  );
});

test('loadConfig merges env file and saved config without leaking secrets in toPublicConfig', () => {
  const dir = makeTempDir();
  const envPath = path.join(dir, '.env');
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(envPath, 'DISCORD_TOKEN=env-token-9999\nGEMINI_API_KEY=env-gemini-1234\n');
  fs.writeFileSync(configPath, JSON.stringify({ aiProvider: 'openai', openaiModel: 'llama3.2' }));

  const cfg = loadConfig({ envPath, configPath, processEnv: {} });
  assert.equal(cfg.discordToken, 'env-token-9999');
  assert.equal(cfg.geminiApiKey, 'env-gemini-1234');
  assert.equal(cfg.aiProvider, 'openai');
  assert.equal(cfg.openaiModel, 'llama3.2');

  const pub = toPublicConfig(cfg);
  assert.equal(pub.hasDiscordToken, true);
  assert.equal(pub.discordTokenHint, '••••9999');
  assert.equal('discordToken' in pub, false);
  assert.equal('geminiApiKey' in pub, false);
  assert.equal('openaiApiKey' in pub, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('estimateCostUsd computes known pricing and returns 0 for unknown models', () => {
  const cost = estimateCostUsd('gemini-2.5-flash-lite', 1_000_000, 1_000_000);
  assert.equal(cost, 0.5);
  assert.equal(estimateCostUsd('my-local-model', 5000, 5000), 0);
});

test('isChannelInFocus respects DMs, channel filters, and guild filters', () => {
  const dms = [{ id: '111111111111111111', name: 'alice' }];
  assert.equal(isChannelInFocus({ active: true, guildIds: [], channelIds: ['222222222222222222'] }, dms, '__dms__', '111111111111111111'), true);
  assert.equal(isChannelInFocus({ active: false, guildIds: [], channelIds: [] }, dms, '333333333333333333', '444444444444444444'), true);
  assert.equal(isChannelInFocus({ active: true, guildIds: [], channelIds: ['222222222222222222'] }, dms, '333333333333333333', '444444444444444444'), false);
  assert.equal(isChannelInFocus({ active: true, guildIds: ['333333333333333333'], channelIds: [] }, dms, '333333333333333333', '444444444444444444'), true);
});

test('formatMsg detects self messages using runtime botId', () => {
  const msg = {
    id: '999999999999999999',
    author: { id: '555555555555555555', username: 'MyBot', bot: true },
    content: 'hello world',
    timestamp: '2026-01-01T12:34:56.000Z',
  };
  const formatted = formatMsg(msg, '555555555555555555');
  assert.equal(formatted.isSelf, true);
  assert.equal(formatted.isBot, true);
  assert.equal(formatted.ts, '12:34');
  assert.equal(formatMsg(msg, '666666666666666666').isSelf, false);
});

test('getInviteUrl builds valid Discord OAuth2 invite URLs only for snowflakes', () => {
  assert.equal(getInviteUrl('bad-id'), '');
  const url = getInviteUrl('123456789012345678');
  assert.match(url, /^https:\/\/discord\.com\/oauth2\/authorize\?client_id=123456789012345678&permissions=\d+&scope=bot$/);
});

test('HTTP API supports detect-local and test-connection with mocked transport', async () => {
  const dir = makeTempDir();
  const app = createApp({
    dataDir: path.join(dir, 'data'),
    envPath: path.join(dir, '.env'),
    processEnv: {},
    autoConnect: false,
    requestJson: async (_method, urlStr) => {
      if (/^http:\/\/(127\.0\.0\.1|localhost):11434\/v1\/models$/.test(urlStr)) {
        return { status: 200, json: { data: [{ id: 'llama3.2' }] } };
      }
      if (urlStr === 'https://discord.com/api/v10/users/@me') {
        return { status: 200, json: { id: '222222222222222222', username: 'TestBot' } };
      }
      return { status: 0, json: null, error: 'offline' };
    },
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const detRes = await fetch(`${base}/api/detect-local`);
    const detData = await detRes.json();
    assert.equal(detData.found.length, 1);
    assert.equal(detData.found[0].name, 'Ollama');
    assert.deepEqual(detData.found[0].models, ['llama3.2']);

    const testRes = await fetch(`${base}/api/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ discordToken: 'mock-token' }),
    });
    const testData = await testRes.json();
    assert.equal(testData.discord.ok, true);
    assert.equal(testData.discord.username, 'TestBot');
    assert.match(testData.inviteUrl, /client_id=222222222222222222/);
  } finally {
    app.stopBackground();
    await new Promise((resolve) => app.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP API supports config redaction, toggle, memory validation, and focus clear', async () => {
  const dir = makeTempDir();
  const app = createApp({
    dataDir: path.join(dir, 'data'),
    envPath: path.join(dir, '.env'),
    processEnv: {},
    autoConnect: false,
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Save config via POST /api/config
    const saveRes = await fetch(`${base}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        discordToken: 'super-secret-token-7788',
        aiProvider: 'openai',
        openaiBaseUrl: 'http://127.0.0.1:11434/v1',
        openaiModel: 'llama3.2',
        replyCooldownMs: 5000,
      }),
    });
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.ok, true);
    assert.equal(saveData.config.discordTokenHint, '••••7788');
    assert.equal('discordToken' in saveData.config, false);

    // Reject unsafe base URL
    const badUrlRes = await fetch(`${base}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ openaiBaseUrl: 'javascript:alert(1)' }),
    });
    assert.equal(badUrlRes.status, 400);

    // Toggle AI
    const togRes = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal((await togRes.json()).aiEnabled, true);

    // Memory validation
    const badMem = await fetch(`${base}/api/memory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'user', id: 'not-a-snowflake', note: 'hi' }),
    });
    assert.equal(badMem.status, 400);

    const goodMem = await fetch(`${base}/api/memory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'user', id: '123456789012345678', name: 'Alice', note: 'Prefers concise replies' }),
    });
    assert.equal(goodMem.status, 200);
    assert.equal((await goodMem.json()).memory.users['123456789012345678'].name, 'Alice');

    // Clear focus
    const focusRes = await fetch(`${base}/api/focus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction: 'clear' }),
    });
    assert.equal((await focusRes.json()).focus.active, false);

    // Invalid channel ID rejected
    const badCh = await fetch(`${base}/api/channel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channelId: '../../secret' }),
    });
    assert.equal(badCh.status, 400);

    // Reject unsafe cross-origin mutating request (CSRF guard)
    const csrfRes = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(csrfRes.status, 403);

    // State does not leak raw secret
    const stateRes = await fetch(`${base}/api/state`);
    const stateText = await stateRes.text();
    assert.equal(stateText.includes('super-secret-token-7788'), false);
  } finally {
    app.stopBackground();
    await new Promise((resolve) => app.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
