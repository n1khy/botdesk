'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeReplyMode } = require('./diagnostics');

const DEFAULT_SYSTEM_PROMPT = `You are a concise, thoughtful participant in a Discord chat.
Only reply when you have something genuinely useful, witty, or context-aware to add.

Guidelines:
- Keep replies compact (usually 1 crisp sentence, 2 max).
- Match the room's tone without sounding robotic or over-eager.
- If a message is just noise ("ok", "?", "lol", single emoji, unrelated command, or side-chatter not directed at you), output exactly: SKIP
- Never repeat a phrase or sentence structure you recently used.`;

const MODEL_PRICES = {
  'gemini-2.5-flash-lite': { input: 0.10, output: 0.40 },
  'gemini-2.5-flash': { input: 0.30, output: 2.50 },
  'gemini-2.0-flash': { input: 0.10, output: 0.40 },
  'gpt-4o-mini': { input: 0.15, output: 0.60 },
  'gpt-4o': { input: 2.50, output: 10.00 },
  'deepseek-chat': { input: 0.27, output: 1.10 },
  'deepseek-reasoner': { input: 0.55, output: 2.19 },
  'mistral-small-latest': { input: 0.10, output: 0.30 },
  'mistral-large-latest': { input: 2.00, output: 6.00 },
  'grok-2-latest': { input: 2.00, output: 10.00 },
  'llama-3.3-70b-versatile': { input: 0.59, output: 0.79 },
};

function isKnownModelPrice(model) {
  return Object.prototype.hasOwnProperty.call(MODEL_PRICES, model);
}

function parseEnvFile(envPath) {
  if (!envPath || !fs.existsSync(envPath)) return {};
  const out = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function readJsonFile(filePath, fallback) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {}
  return fallback;
}

function writeJsonFile(filePath, value) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), { mode: 0o600 });
}

function maskSecret(secret) {
  const s = String(secret || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `••••${s.slice(-4)}`;
}

function isSnowflake(id) {
  return /^\d{17,20}$/.test(String(id || '').trim());
}

function normalizeBaseUrl(urlStr) {
  const raw = String(urlStr || '').trim().replace(/\/+$/, '');
  if (!raw) return 'https://api.openai.com/v1';
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Base URL must start with http:// or https://');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0'
  ) {
    throw new Error('Blocked unsafe metadata or link-local Base URL');
  }
  return raw;
}

function normalizeProvider(provider) {
  return String(provider || '').trim().toLowerCase() === 'openai' ? 'openai' : 'gemini';
}

function estimateCostUsd(model, inputTokens, outputTokens) {
  const price = MODEL_PRICES[model];
  if (!price) return 0;
  return (inputTokens / 1e6) * price.input + (outputTokens / 1e6) * price.output;
}

function loadConfig({ envPath, configPath, processEnv = process.env } = {}) {
  const fileEnv = parseEnvFile(envPath);
  const saved = readJsonFile(configPath, {});
  const pick = (key, fallback = '') => {
    if (processEnv[key] !== undefined && processEnv[key] !== '') return processEnv[key];
    if (fileEnv[key] !== undefined && fileEnv[key] !== '') return fileEnv[key];
    return fallback;
  };

  const provider = normalizeProvider(saved.aiProvider || pick('AI_PROVIDER', 'gemini'));
  const cooldownRaw = saved.replyCooldownMs ?? pick('REPLY_COOLDOWN_MS', '10000');
  const cooldownMs = Math.max(1000, parseInt(String(cooldownRaw), 10) || 10000);

  return {
    discordToken: String(saved.discordToken ?? pick('DISCORD_TOKEN', '')).trim(),
    aiProvider: provider,
    geminiApiKey: String(saved.geminiApiKey ?? pick('GEMINI_API_KEY', '')).trim(),
    geminiModel: String(saved.geminiModel ?? pick('GEMINI_MODEL', 'gemini-2.5-flash-lite')).trim() || 'gemini-2.5-flash-lite',
    openaiApiKey: String(saved.openaiApiKey ?? pick('OPENAI_API_KEY', '')).trim(),
    openaiBaseUrl: String(saved.openaiBaseUrl ?? pick('OPENAI_BASE_URL', 'https://api.openai.com/v1')).trim() || 'https://api.openai.com/v1',
    openaiModel: String(saved.openaiModel ?? pick('OPENAI_MODEL', 'gpt-4o-mini')).trim() || 'gpt-4o-mini',
    systemPrompt: String(saved.systemPrompt ?? DEFAULT_SYSTEM_PROMPT).trim() || DEFAULT_SYSTEM_PROMPT,
    replyMode: normalizeReplyMode(saved.replyMode ?? pick('REPLY_MODE', 'auto')),
    replyCooldownMs: cooldownMs,
  };
}

function getActiveModel(cfg) {
  return cfg.aiProvider === 'openai' ? cfg.openaiModel : cfg.geminiModel;
}

function hasActiveAiKey(cfg) {
  if (cfg.aiProvider === 'openai') {
    // Local endpoints like Ollama / LM Studio may not require an API key
    if (cfg.openaiApiKey) return true;
    try {
      const host = new URL(cfg.openaiBaseUrl).hostname;
      return host === '127.0.0.1' || host === 'localhost' || host === '::1';
    } catch {
      return false;
    }
  }
  return Boolean(cfg.geminiApiKey);
}

function toPublicConfig(cfg) {
  return {
    aiProvider: cfg.aiProvider,
    geminiModel: cfg.geminiModel,
    openaiBaseUrl: cfg.openaiBaseUrl,
    openaiModel: cfg.openaiModel,
    systemPrompt: cfg.systemPrompt,
    replyMode: cfg.replyMode,
    replyCooldownMs: cfg.replyCooldownMs,
    hasDiscordToken: Boolean(cfg.discordToken),
    discordTokenHint: maskSecret(cfg.discordToken),
    hasGeminiKey: Boolean(cfg.geminiApiKey),
    geminiKeyHint: maskSecret(cfg.geminiApiKey),
    hasOpenaiKey: Boolean(cfg.openaiApiKey),
    openaiKeyHint: maskSecret(cfg.openaiApiKey),
    hasAiKey: hasActiveAiKey(cfg),
    activeModel: getActiveModel(cfg),
  };
}

function getInviteUrl(botId) {
  if (!isSnowflake(botId)) return '';
  // View Channels, Send Messages, Embed Links, Read Message History, Add Reactions, Connect, Speak
  const permissions = '3147776';
  return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(botId)}&permissions=${permissions}&scope=bot`;
}

module.exports = {
  DEFAULT_SYSTEM_PROMPT,
  MODEL_PRICES,
  parseEnvFile,
  readJsonFile,
  writeJsonFile,
  maskSecret,
  isSnowflake,
  normalizeBaseUrl,
  normalizeProvider,
  estimateCostUsd,
  isKnownModelPrice,
  getInviteUrl,
  loadConfig,
  getActiveModel,
  hasActiveAiKey,
  toPublicConfig,
};
