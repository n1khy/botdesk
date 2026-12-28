#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const WebSocket = require('ws');
const {
  DEFAULT_SYSTEM_PROMPT,
  readJsonFile,
  writeJsonFile,
  isSnowflake,
  normalizeBaseUrl,
  normalizeProvider,
  estimateCostUsd,
  getInviteUrl,
  loadConfig,
  getActiveModel,
  hasActiveAiKey,
  toPublicConfig,
} = require('./lib/config');
const { humanizeDiscordError, normalizeReplyMode, shouldAiReply } = require('./lib/diagnostics');
const { PROVIDER_PRESETS, PERSONA_PRESETS } = require('./lib/presets');

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function reqJson(method, urlStr, headers, bodyObj) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      return resolve({ status: 0, json: null, error: e.message });
    }
    const transport = u.protocol === 'http:' ? http : https;
    const body = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = transport.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + u.search,
        method,
        headers: {
          ...headers,
          ...(body
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body),
              }
            : {}),
        },
        timeout: 15000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, json: null });
          }
        });
      }
    );
    req.on('error', (e) => resolve({ status: 0, json: null, error: e.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ status: 0, json: null, error: 'timeout' });
    });
    if (body) req.write(body);
    req.end();
  });
}

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let bytes = 0;
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function formatMsg(m, botId) {
  const avatar = m.author?.avatar
    ? `https://cdn.discordapp.com/avatars/${m.author.id}/${m.author.avatar}.png?size=64`
    : null;
  const attachments = Array.isArray(m.attachments)
    ? m.attachments.map((a) => ({
        url: a.url,
        filename: a.filename || 'file',
        contentType: a.content_type || '',
      }))
    : [];
  const embeds = Array.isArray(m.embeds)
    ? m.embeds
        .map((e) => ({
          title: e.title || null,
          description: e.description || null,
          url: e.url || null,
          image: e.image?.url || e.thumbnail?.url || null,
          video: e.video?.url || null,
        }))
        .filter((e) => e.image || e.video || e.title || e.description)
    : [];
  const ref = m.referenced_message;
  return {
    id: m.id,
    authorId: m.author?.id || null,
    author: m.author?.global_name || m.author?.username || 'unknown',
    avatar,
    isBot: Boolean(m.author?.bot),
    isSelf: Boolean(botId && m.author?.id === botId),
    content: m.content || '',
    attachments,
    embeds,
    ts: m.timestamp ? m.timestamp.slice(11, 16) : new Date().toISOString().slice(11, 16),
    replyTo: m.message_reference?.message_id || null,
    replyAuthor: ref?.author?.global_name || ref?.author?.username || null,
    replySnippet: ref?.content ? ref.content.slice(0, 60) : null,
    mentions: Array.isArray(m.mentions)
      ? Object.fromEntries(m.mentions.map((u) => [u.id, u.global_name || u.username]))
      : {},
    reactions: Array.isArray(m.reactions)
      ? m.reactions.map((r) => ({
          emoji: r.emoji?.id
            ? { id: r.emoji.id, name: r.emoji.name || 'emoji', animated: Boolean(r.emoji.animated) }
            : { id: null, name: r.emoji?.name || '👍', animated: false },
          count: r.count || 0,
          me: Boolean(r.me),
        }))
      : [],
    stickers: Array.isArray(m.sticker_items)
      ? m.sticker_items.map((s) => ({
          id: s.id,
          name: s.name || 'sticker',
          formatType: s.format_type || 1,
        }))
      : [],
  };
}

function isChannelInFocus(focus, dms, guildId, channelId) {
  if (guildId === '__dms__' || (dms || []).some((d) => d.id === channelId)) return true;
  if (!focus || !focus.active) return true;
  if (focus.channelIds.includes(channelId)) return true;
  if (focus.guildIds.includes(guildId) && focus.channelIds.length === 0) return true;
  return false;
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function createApp(options = {}) {
  const rootDir = options.rootDir || __dirname;
  const dataDir = options.dataDir || path.join(rootDir, 'data');
  const envPath = options.envPath || path.join(rootDir, '.env');
  const indexPath = options.indexPath || path.join(rootDir, 'index.html');
  const configPath = path.join(dataDir, 'config.json');
  const dmsPath = path.join(dataDir, 'dms.json');
  const memoryPath = path.join(dataDir, 'memory.json');
  const usagePath = path.join(dataDir, 'usage.json');
  const pollIntervalMs =
    options.pollIntervalMs || Math.max(1000, parseInt(process.env.POLL_INTERVAL_MS || '3000', 10) || 3000);
  const requestJson = options.requestJson || reqJson;

  const config = loadConfig({ envPath, configPath, processEnv: options.processEnv || process.env });

  function loadMemory() {
    const m = readJsonFile(memoryPath, {});
    return {
      servers: m && typeof m.servers === 'object' && m.servers ? m.servers : {},
      channels: m && typeof m.channels === 'object' && m.channels ? m.channels : {},
      users: m && typeof m.users === 'object' && m.users ? m.users : {},
    };
  }

  function loadSavedDms() {
    const d = readJsonFile(dmsPath, []);
    return Array.isArray(d) ? d : [];
  }

  function defaultUsage() {
    return {
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedUsd: 0,
      skips: 0,
      manualSent: 0,
      errors: 0,
      unpricedRequests: 0,
    };
  }

  function loadSavedUsage() {
    const u = readJsonFile(usagePath, null);
    if (!u || typeof u !== 'object') return defaultUsage();
    return { ...defaultUsage(), ...u };
  }

  function persistUsage() {
    try {
      writeJsonFile(usagePath, state.usage);
    } catch {}
  }

  const memory = loadMemory();

  const state = {
    aiEnabled: false,
    botUser: null, // { id, username, avatar }
    guildId: null,
    guilds: [],
    dms: loadSavedDms(),
    voice: { connected: false, guildId: null, channelId: null, channelName: null },
    focus: { active: false, guildIds: [], channelIds: [], summary: 'All channels (no focus filter)' },
    channelId: null,
    channels: [],
    status: config.discordToken ? 'idle' : 'setup',
    activity: config.discordToken
      ? 'Ready. Toggle AI ON to auto-reply or type below to send manually.'
      : 'Open Settings to add your Discord bot token and AI API key.',
    lastId: null,
    lastReplyAt: 0,
    lastReplyAtByChannel: {},
    rateLimitedUntil: 0,
    messages: [],
    logs: [],
    usage: loadSavedUsage(),
  };

  const sseClients = new Set();

  function broadcast(event, data) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function pushLog(text) {
    const entry = { ts: new Date().toISOString().slice(11, 19), text: String(text) };
    state.logs.unshift(entry);
    if (state.logs.length > 80) state.logs.pop();
    broadcast('log', entry);
  }

  function setStatus(status, activity) {
    state.status = status;
    if (activity) state.activity = activity;
    broadcast('status', { status: state.status, activity: state.activity });
  }

  function channelName(id) {
    if (!id) return 'No channel selected';
    const dm = state.dms.find((d) => d.id === id);
    if (dm) return `DM · @${dm.name}`;
    for (const g of state.guilds) {
      const ch = (g.channels || []).find((c) => c.id === id);
      if (ch) return `${g.name} · ${ch.kind === 'voice' ? '🔊 ' : '#'}${ch.name}`;
    }
    return id;
  }

  function getPublicState() {
    const cfg = toPublicConfig(config);
    return {
      aiEnabled: state.aiEnabled,
      botUser: state.botUser,
      guildId: state.guildId,
      guilds: state.guilds,
      dms: state.dms,
      voice: state.voice,
      focus: state.focus,
      channelId: state.channelId,
      channels: state.channels,
      model: cfg.activeModel,
      aiProvider: cfg.aiProvider,
      status: state.status,
      activity: state.activity,
      messages: state.messages.slice(-60),
      logs: state.logs.slice(0, 40),
      usage: state.usage,
      hasDiscordToken: cfg.hasDiscordToken,
      hasAiKey: cfg.hasAiKey,
      config: cfg,
    };
  }

  function authHeaders() {
    return { Authorization: `Bot ${config.discordToken}` };
  }

  async function loadBotIdentity() {
    if (!config.discordToken) {
      state.botUser = null;
      return;
    }
    const res = await requestJson('GET', 'https://discord.com/api/v10/users/@me', authHeaders());
    if (res.status >= 200 && res.status < 300 && res.json?.id) {
      state.botUser = {
        id: res.json.id,
        username: res.json.global_name || res.json.username || 'Bot',
        avatar: res.json.avatar
          ? `https://cdn.discordapp.com/avatars/${res.json.id}/${res.json.avatar}.png?size=64`
          : null,
      };
      pushLog(`Connected as ${state.botUser.username}`);
    } else {
      state.botUser = null;
      state.usage.errors += 1;
      const hint = humanizeDiscordError(res.status, res.json?.code, res.json?.message || res.error);
      pushLog(`Failed to verify Discord token: ${hint}`);
      setStatus('error', hint);
    }
    broadcast('state', getPublicState());
  }

  async function loadGuildsAndChannels() {
    if (!config.discordToken) return;
    const gRes = await requestJson('GET', 'https://discord.com/api/v10/users/@me/guilds', authHeaders());
    if (!Array.isArray(gRes.json)) {
      pushLog(`Could not load servers (HTTP ${gRes.status})`);
      return;
    }
    const loaded = [];
    for (const g of gRes.json) {
      const cRes = await requestJson(
        'GET',
        `https://discord.com/api/v10/guilds/${g.id}/channels`,
        authHeaders()
      );
      const channels = Array.isArray(cRes.json)
        ? cRes.json
            .filter((c) => c.type === 0 || c.type === 5 || c.type === 2 || c.type === 13)
            .sort((a, b) => {
              const ak = a.type === 2 || a.type === 13 ? 1 : 0;
              const bk = b.type === 2 || b.type === 13 ? 1 : 0;
              if (ak !== bk) return ak - bk;
              return (a.position || 0) - (b.position || 0);
            })
            .map((c) => ({
              id: c.id,
              name: c.name,
              kind: c.type === 2 || c.type === 13 ? 'voice' : 'text',
            }))
        : [];
      loaded.push({ id: g.id, name: g.name, icon: g.icon || null, channels });
    }
    state.guilds = loaded;

    const currentOwner = state.channelId
      ? loaded.find((g) => g.channels.some((c) => c.id === state.channelId))
      : null;
    const fallbackGuild = currentOwner || loaded[0] || null;
    if (fallbackGuild) {
      state.guildId = fallbackGuild.id;
      state.channels = fallbackGuild.channels;
      if (!state.channelId || !currentOwner) {
        const firstText = fallbackGuild.channels.find((c) => c.kind === 'text') || fallbackGuild.channels[0];
        state.channelId = firstText ? firstText.id : null;
      }
    }
    pushLog(`Loaded ${loaded.length} server${loaded.length === 1 ? '' : 's'}`);
    broadcast('state', getPublicState());
  }

  async function loadInitialMessages() {
    if (!config.discordToken) {
      setStatus('setup', 'Open Settings to add your Discord bot token.');
      broadcast('state', getPublicState());
      return;
    }
    if (!state.channelId || !isSnowflake(state.channelId)) {
      state.messages = [];
      state.lastId = null;
      setStatus('idle', 'Select a channel to start chatting.');
      broadcast('state', getPublicState());
      return;
    }
    setStatus('polling', `Loading recent messages from ${channelName(state.channelId)}...`);
    const res = await requestJson(
      'GET',
      `https://discord.com/api/v10/channels/${state.channelId}/messages?limit=25`,
      authHeaders()
    );
    state.messages = [];
    state.lastId = null;
    if (Array.isArray(res.json)) {
      const botId = state.botUser?.id || null;
      for (const m of res.json.reverse()) {
        state.messages.push(formatMsg(m, botId));
        state.lastId = m.id;
      }
      pushLog(`Loaded ${state.messages.length} messages in ${channelName(state.channelId)}`);
      setStatus(
        'idle',
        state.aiEnabled ? `Watching ${channelName(state.channelId)}` : 'AI paused — manual mode ready'
      );
    } else {
      state.usage.errors += 1;
      const hint = humanizeDiscordError(res.status, res.json?.code, res.json?.message || res.error);
      pushLog(`Failed to load channel: ${hint}`);
      setStatus('error', hint);
    }
    broadcast('state', getPublicState());
  }

  async function callAi(systemPrompt, userPrompt, { temperature = 0.75, maxOutputTokens = 140, jsonMode = false } = {}) {
    const model = getActiveModel(config);

    if (config.aiProvider === 'openai') {
      if (!hasActiveAiKey(config)) {
        return { ok: false, error: 'Missing OpenAI-compatible API key in Settings' };
      }
      let base;
      try {
        base = normalizeBaseUrl(config.openaiBaseUrl);
      } catch (e) {
        return { ok: false, error: e.message };
      }
      const headers = {};
      if (config.openaiApiKey) headers.Authorization = `Bearer ${config.openaiApiKey}`;
      const body = {
        model,
        temperature,
        max_tokens: maxOutputTokens,
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          { role: 'user', content: userPrompt },
        ],
      };
      if (jsonMode) body.response_format = { type: 'json_object' };
      const res = await requestJson('POST', `${base}/chat/completions`, headers, body);
      if (res.status < 200 || res.status >= 300 || !res.json) {
        return {
          ok: false,
          status: res.status,
          error: res.json?.error?.message || res.error || `HTTP ${res.status}`,
        };
      }
      const usage = res.json.usage || {};
      const inTok = usage.prompt_tokens || 0;
      const outTok = usage.completion_tokens || 0;
      const text = res.json.choices?.[0]?.message?.content?.trim() || '';
      return { ok: true, text, inTok, outTok, model };
    }

    // Default: Gemini
    if (!config.geminiApiKey) {
      return { ok: false, error: 'Missing Gemini API key in Settings' };
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    const payload = {
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };
    if (systemPrompt) payload.system_instruction = { parts: [{ text: systemPrompt }] };
    const res = await requestJson('POST', url, {}, payload);
    if (res.status < 200 || res.status >= 300 || !res.json) {
      return {
        ok: false,
        status: res.status,
        error: res.json?.error?.message || res.error || `HTTP ${res.status}`,
      };
    }
    const meta = res.json.usageMetadata || {};
    const inTok = meta.promptTokenCount || 0;
    const outTok = meta.candidatesTokenCount || 0;
    const text = res.json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
    return { ok: true, text, inTok, outTok, model };
  }

  function recordUsage(inTok, outTok, model) {
    state.usage.requests += 1;
    state.usage.inputTokens += inTok;
    state.usage.outputTokens += outTok;
    state.usage.totalTokens += inTok + outTok;
    const cost = estimateCostUsd(model, inTok, outTok);
    state.usage.estimatedUsd += cost;
    if (cost === 0 && !String(config.openaiBaseUrl || '').includes('127.0.0.1') && !String(config.openaiBaseUrl || '').includes('localhost')) {
      if (inTok > 0 || outTok > 0) state.usage.unpricedRequests = (state.usage.unpricedRequests || 0) + 1;
    }
    persistUsage();
    broadcast('usage', state.usage);
  }

  async function askAiReply(targetMsg) {
    if (!hasActiveAiKey(config)) {
      pushLog('AI API key missing — open Settings to configure');
      return null;
    }
    setStatus('thinking', `Thinking about reply to ${targetMsg.author}...`);
    const relevantUsers = new Set();
    const recent = state.messages.slice(-25);
    for (const m of recent) {
      if (m.authorId && !m.isSelf) relevantUsers.add(m.authorId);
    }
    const noteLines = [];
    if (state.guildId && memory.servers[state.guildId]) {
      noteLines.push(`Server note: ${memory.servers[state.guildId]}`);
    }
    if (state.channelId && memory.channels[state.channelId]) {
      noteLines.push(`Channel note: ${memory.channels[state.channelId]}`);
    }
    for (const uid of relevantUsers) {
      const u = memory.users[uid];
      if (u?.note) noteLines.push(`About ${u.name || uid}: ${u.note}`);
    }
    const memoryBlock = noteLines.length > 0 ? `Context notes:\n${noteLines.join('\n')}\n\n` : '';
    const botLabel = state.botUser?.username || 'Bot';
    const ctx = recent
      .map((m) => {
        const who = m.isSelf ? `${botLabel} (you)` : m.author;
        const rep = m.replySnippet ? ` [replying to "${m.replySnippet}"]` : '';
        return `${who}${rep}: ${m.content}`;
      })
      .join('\n');
    const place = channelName(state.channelId);
    const prompt = `Where you are: ${place}\n${memoryBlock}Conversation so far:\n${ctx}\n\nLatest message to consider replying to:\n${targetMsg.author}: ${targetMsg.content}\n\nWrite a sharp, specific, context-aware reply (or exactly SKIP if there is no real value to add).\nIf you learned a genuinely durable fact worth remembering (like ChatGPT/Gemini memory — a user's preference, channel norm, or server vibe), you may append one final line:\nMEMORY: user|short fact\nor MEMORY: channel|short fact\nor MEMORY: server|short fact\nOtherwise omit the MEMORY line completely.`;

    const out = await callAi(config.systemPrompt, prompt, {
      temperature: 0.75,
      maxOutputTokens: 160,
    });
    if (!out.ok) {
      state.usage.errors += 1;
      pushLog(`AI error: ${out.error}`);
      broadcast('usage', state.usage);
      setStatus('error', `AI error: ${out.error}`);
      return null;
    }
    recordUsage(out.inTok, out.outTok, out.model);

    let rawText = (out.text || '').trim();
    const memMatch = rawText.match(/(?:^|\n)MEMORY:\s*(user|channel|server)\s*\|\s*(.+)$/i);
    if (memMatch) {
      const memScope = memMatch[1].toLowerCase();
      const memFact = memMatch[2].trim().slice(0, 300);
      rawText = rawText.replace(memMatch[0], '').trim();
      if (memFact) {
        if (memScope === 'user' && targetMsg.authorId && isSnowflake(targetMsg.authorId)) {
          memory.users[targetMsg.authorId] = {
            name: targetMsg.author || '',
            note: memFact,
          };
        } else if (memScope === 'channel' && state.channelId && isSnowflake(state.channelId)) {
          memory.channels[state.channelId] = memFact;
        } else if (memScope === 'server' && state.guildId && isSnowflake(state.guildId)) {
          memory.servers[state.guildId] = memFact;
        }
        writeJsonFile(memoryPath, memory);
        broadcast('memory', memory);
        pushLog(`AI remembered (${memScope}): ${memFact}`);
      }
    }

    if (!rawText || rawText.toUpperCase() === 'SKIP') {
      state.usage.skips += 1;
      broadcast('usage', state.usage);
      pushLog(`AI skipped reply to ${targetMsg.author}`);
      return null;
    }
    return rawText.replace(/^["']|["']$/g, '').slice(0, 2000);
  }

  async function sendDiscordMessage(content, replyToId, sourceLabel = 'manual', stickerIds = []) {
    const trimmed = String(content || '').trim();
    const validStickers = Array.isArray(stickerIds) ? stickerIds.filter(isSnowflake).slice(0, 3) : [];
    if (!config.discordToken || (!trimmed && validStickers.length === 0)) {
      return { ok: false, error: 'Missing Discord token or empty message' };
    }
    if (!state.channelId || !isSnowflake(state.channelId)) {
      return { ok: false, error: 'No valid channel selected' };
    }
    setStatus('sending', `Sending (${sourceLabel})...`);
    const payload = {};
    if (trimmed) payload.content = trimmed.slice(0, 2000);
    if (validStickers.length > 0) payload.sticker_ids = validStickers;
    if (replyToId && isSnowflake(replyToId)) {
      payload.message_reference = { message_id: String(replyToId) };
    }

    const res = await requestJson(
      'POST',
      `https://discord.com/api/v10/channels/${state.channelId}/messages`,
      authHeaders(),
      payload
    );
    if (res.status >= 200 && res.status < 300 && res.json) {
      const fm = formatMsg(res.json, state.botUser?.id || null);
      if (!state.messages.some((x) => x.id === fm.id)) {
        state.messages.push(fm);
        if (state.messages.length > 80) state.messages.shift();
        broadcast('message', fm);
      }
      state.lastId = fm.id;
      state.lastReplyAt = Date.now();
      state.lastReplyAtByChannel[state.channelId] = state.lastReplyAt;
      if (sourceLabel === 'manual') {
        state.usage.manualSent += 1;
        broadcast('usage', state.usage);
      }
      pushLog(`[${sourceLabel}] Sent: "${fm.content.slice(0, 60)}"`);
      setStatus(
        'idle',
        state.aiEnabled ? `Watching ${channelName(state.channelId)}` : 'AI paused — manual mode ready'
      );
      return { ok: true, message: fm };
    }
    state.usage.errors += 1;
    broadcast('usage', state.usage);
    const errMsg = humanizeDiscordError(res.status, res.json?.code, res.json?.message || res.error);
    pushLog(`Send failed (${res.status}): ${errMsg}`);
    setStatus('error', errMsg);
    return { ok: false, error: errMsg };
  }

  async function applyNaturalFocus(instruction) {
    const text = String(instruction || '').trim();
    if (!text || /^(clear|reset|all|none|stop focus|off)$/i.test(text)) {
      state.focus = { active: false, guildIds: [], channelIds: [], summary: 'All channels (no focus filter)' };
      pushLog('Focus cleared — AI can reply in any channel');
      broadcast('focus', state.focus);
      return { ok: true, focus: state.focus };
    }

    if (!hasActiveAiKey(config)) {
      return { ok: false, error: 'Configure an AI API key in Settings to use natural-language focus.' };
    }

    const catalog = {
      current: { guildId: state.guildId, channelId: state.channelId, name: channelName(state.channelId) },
      aiEnabled: state.aiEnabled,
      dms: state.dms.map((d) => ({ channelId: d.id, name: d.name, userId: d.userId })),
      guilds: state.guilds.map((g) => ({
        guildId: g.id,
        name: g.name,
        channels: (g.channels || []).map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
      })),
    };

    const prompt = `You are the smart command router for the BotDesk Discord bot control app.
Interpret the user's natural-language instruction against this live catalog (servers, text/voice channels, DMs, and current channel).

Catalog:
${JSON.stringify(catalog)}

User instruction: "${text}"

Return ONLY valid JSON (no markdown fences) with this exact shape:
{
  "active": true,
  "guildIds": ["..."],
  "channelIds": ["..."],
  "switchToChannelId": null,
  "aiEnabled": null,
  "summary": "short human readable summary"
}

Rules:
- Match DMs by name (even partial/fuzzy like "alice" for "Alice ✨") and put their channelId in channelIds.
- Match servers and channels by fuzzy name (ignore emojis/dots/case).
- If the user says "here" or "this channel", use catalog.current.channelId.
- If the user names a specific channel or DM, put its ID in channelIds (and set switchToChannelId to it if there is a single clear target).
- If the user names an entire server with no specific channel, put its ID in guildIds and leave channelIds empty.
- If the user asks to turn AI on/off/pause/resume, set aiEnabled to true or false; otherwise null.
- If the user wants to stop focusing / allow all, set active: false.`;

    const out = await callAi('', prompt, {
      temperature: 0.1,
      maxOutputTokens: 256,
      jsonMode: true,
    });
    if (!out.ok) {
      pushLog(`Focus parse failed: ${out.error}`);
      return { ok: false, error: out.error };
    }
    recordUsage(out.inTok, out.outTok, out.model);

    try {
      const parsed = JSON.parse((out.text || '{}').replace(/^```json\s*|\s*```$/g, ''));
      const active = Boolean(parsed.active);
      state.focus = {
        active,
        guildIds: Array.isArray(parsed.guildIds) ? parsed.guildIds.map(String).filter(isSnowflake) : [],
        channelIds: Array.isArray(parsed.channelIds) ? parsed.channelIds.map(String).filter(isSnowflake) : [],
        summary: parsed.summary || (active ? `Focused on "${text}"` : 'All channels (no focus filter)'),
      };
      if (typeof parsed.aiEnabled === 'boolean') {
        state.aiEnabled = parsed.aiEnabled;
        broadcast('toggle', { aiEnabled: state.aiEnabled });
        pushLog(`AI auto-reply turned ${state.aiEnabled ? 'ON' : 'OFF'}`);
      }
      if (parsed.switchToChannelId && isSnowflake(parsed.switchToChannelId)) {
        const targetId = String(parsed.switchToChannelId);
        if (targetId !== state.channelId) {
          state.channelId = targetId;
          const dm = state.dms.find((d) => d.id === targetId);
          if (dm) {
            state.guildId = '__dms__';
          } else {
            const owner = state.guilds.find((g) => (g.channels || []).some((c) => c.id === targetId));
            if (owner) {
              state.guildId = owner.id;
              state.channels = owner.channels;
            }
          }
          await loadInitialMessages();
        }
      }
      pushLog(`Focus updated: ${state.focus.summary}`);
      broadcast('focus', state.focus);
      return { ok: true, focus: state.focus };
    } catch (e) {
      pushLog(`Focus JSON error: ${e.message}`);
      return { ok: false, error: 'Could not parse AI response' };
    }
  }

  let pollingBusy = false;
  async function pollLoop() {
    if (pollingBusy || !config.discordToken || !state.channelId || !isSnowflake(state.channelId)) return;
    if (Date.now() < state.rateLimitedUntil) return;
    pollingBusy = true;
    try {
      const after = state.lastId && isSnowflake(state.lastId) ? `&after=${state.lastId}` : '';
      const res = await requestJson(
        'GET',
        `https://discord.com/api/v10/channels/${state.channelId}/messages?limit=10${after}`,
        authHeaders()
      );
      if (res.status === 429) {
        const retrySec = Number(res.json?.retry_after) || 5;
        state.rateLimitedUntil = Date.now() + Math.max(1000, Math.ceil(retrySec * 1000));
        pushLog(`Rate limited by Discord — pausing polling for ${Math.ceil(retrySec)}s`);
        return;
      }
      if (Array.isArray(res.json) && res.json.length > 0) {
        const botId = state.botUser?.id || null;
        const sorted = res.json.sort((a, b) => (BigInt(a.id) > BigInt(b.id) ? 1 : -1));
        const newHumans = [];
        for (const m of sorted) {
          state.lastId = m.id;
          if (!state.messages.some((x) => x.id === m.id)) {
            const fm = formatMsg(m, botId);
            state.messages.push(fm);
            if (state.messages.length > 80) state.messages.shift();
            broadcast('message', fm);
            if (!fm.isBot && !fm.isSelf && fm.content.trim()) {
              newHumans.push(fm);
            }
          }
        }

        const lastChReply = state.lastReplyAtByChannel[state.channelId] || 0;
        if (
          state.aiEnabled &&
          isChannelInFocus(state.focus, state.dms, state.guildId, state.channelId) &&
          newHumans.length > 0 &&
          Date.now() - lastChReply >= config.replyCooldownMs
        ) {
          const candidates = newHumans.filter((m) =>
            shouldAiReply({ replyMode: config.replyMode, msg: m, botId })
          );
          if (candidates.length > 0) {
            const target = candidates[candidates.length - 1];
            const reply = await askAiReply(target);
            if (reply && state.aiEnabled) {
              await sendDiscordMessage(reply, target.id, 'AI');
            } else {
              setStatus(
                'idle',
                state.aiEnabled ? `Watching ${channelName(state.channelId)}` : 'AI paused'
              );
            }
          }
        }
      }
    } finally {
      pollingBusy = false;
    }
  }

  // Minimal Discord Gateway WebSocket for live VC join/leave (op 4)
  let gw = null;
  let gwReady = false;
  let gwHeartbeat = null;
  let gwSeq = null;

  function resetGateway() {
    gwReady = false;
    gwSeq = null;
    if (gwHeartbeat) {
      clearInterval(gwHeartbeat);
      gwHeartbeat = null;
    }
    if (gw) {
      try {
        gw.close();
      } catch {}
      gw = null;
    }
  }

  function ensureGateway() {
    if (gw && (gw.readyState === WebSocket.OPEN || gw.readyState === WebSocket.CONNECTING)) {
      return Promise.resolve(gwReady);
    }
    return new Promise((resolve) => {
      gwReady = false;
      gw = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
      const timeout = setTimeout(() => resolve(false), 8000);
      gw.on('message', (raw) => {
        try {
          const p = JSON.parse(raw.toString());
          if (p.s !== null && p.s !== undefined) gwSeq = p.s;
          if (p.op === 10) {
            if (gwHeartbeat) clearInterval(gwHeartbeat);
            gwHeartbeat = setInterval(() => {
              if (gw && gw.readyState === WebSocket.OPEN) {
                gw.send(JSON.stringify({ op: 1, d: gwSeq }));
              }
            }, p.d.heartbeat_interval);
            gw.send(
              JSON.stringify({
                op: 2,
                d: {
                  token: config.discordToken,
                  intents: 1 << 7, // GUILD_VOICE_STATES
                  properties: { os: process.platform, browser: 'botdesk', device: 'botdesk' },
                },
              })
            );
          } else if (p.t === 'READY') {
            gwReady = true;
            clearTimeout(timeout);
            pushLog('Voice gateway connected');
            resolve(true);
          }
        } catch {}
      });
      gw.on('close', () => {
        gwReady = false;
        if (gwHeartbeat) {
          clearInterval(gwHeartbeat);
          gwHeartbeat = null;
        }
        clearTimeout(timeout);
        resolve(false);
      });
      gw.on('error', () => {
        clearTimeout(timeout);
        resolve(false);
      });
    });
  }

  async function sendVoiceState(guildId, channelId) {
    if (!config.discordToken || !isSnowflake(guildId)) return false;
    const ready = await ensureGateway();
    if (!ready || !gw || gw.readyState !== WebSocket.OPEN) return false;
    gw.send(
      JSON.stringify({
        op: 4,
        d: { guild_id: guildId, channel_id: channelId, self_mute: false, self_deaf: false },
      })
    );
    return true;
  }

  async function reconnectDiscord() {
    resetGateway();
    state.guilds = [];
    state.channels = [];
    state.messages = [];
    state.guildId = null;
    state.channelId = null;
    state.lastId = null;
    state.voice = { connected: false, guildId: null, channelId: null, channelName: null };
    if (!config.discordToken) {
      state.botUser = null;
      setStatus('setup', 'Open Settings to add your Discord bot token.');
      broadcast('state', getPublicState());
      return;
    }
    await loadBotIdentity();
    if (state.botUser) {
      await loadGuildsAndChannels();
      await loadInitialMessages();
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || '/', `http://127.0.0.1`);

      // Reject cross-origin mutating requests (CSRF guard for local API)
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin) {
        try {
          const originHost = new URL(req.headers.origin).hostname;
          if (originHost !== '127.0.0.1' && originHost !== 'localhost' && originHost !== '[::1]') {
            return sendJson(res, 403, { ok: false, error: 'Cross-origin request blocked' });
          }
        } catch {
          return sendJson(res, 403, { ok: false, error: 'Invalid Origin header' });
        }
      }

      if (req.method === 'GET' && u.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(indexPath, 'utf8'));
      }

      if (req.method === 'GET' && u.pathname === '/api/state') {
        return sendJson(res, 200, getPublicState());
      }

      if (req.method === 'GET' && u.pathname === '/api/config') {
        return sendJson(res, 200, {
          ...toPublicConfig(config),
          inviteUrl: getInviteUrl(state.botUser?.id),
        });
      }

      if (req.method === 'GET' && u.pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          node: process.version,
          uptimeSec: Math.floor(process.uptime()),
          discordConnected: Boolean(state.botUser),
          hasDiscordToken: Boolean(config.discordToken),
          hasAiKey: hasActiveAiKey(config),
          aiProvider: config.aiProvider,
          activeModel: getActiveModel(config),
          guildCount: state.guilds.length,
          voiceConnected: state.voice.connected,
        });
      }

      if (req.method === 'GET' && u.pathname === '/api/presets') {
        return sendJson(res, 200, { providers: PROVIDER_PRESETS, personas: PERSONA_PRESETS });
      }

      if (req.method === 'GET' && u.pathname === '/api/detect-local') {
        const candidates = PROVIDER_PRESETS.filter((p) => p.kind === 'local' && p.baseUrl);
        const results = await Promise.all(
          candidates.map(async (c) => {
            const r = await requestJson('GET', `${c.baseUrl}/models`, {});
            if (r.status >= 200 && r.status < 300 && Array.isArray(r.json?.data)) {
              return {
                id: c.id,
                name: c.name,
                baseUrl: c.baseUrl,
                models: r.json.data.map((m) => m.id).filter(Boolean).slice(0, 10),
              };
            }
            return null;
          })
        );
        return sendJson(res, 200, { found: results.filter(Boolean) });
      }

      if (req.method === 'POST' && u.pathname === '/api/test-connection') {
        const body = await readBody(req, 12 * 1024 * 1024);
        const tokenToTest =
          typeof body.discordToken === 'string' && body.discordToken.trim()
            ? body.discordToken.trim()
            : config.discordToken;
        const result = {
          discord: { ok: false, error: 'Not configured' },
          ai: { ok: false, skipped: true },
          inviteUrl: '',
        };

        if (tokenToTest) {
          const dRes = await requestJson('GET', 'https://discord.com/api/v10/users/@me', {
            Authorization: `Bot ${tokenToTest}`,
          });
          if (dRes.status >= 200 && dRes.status < 300 && dRes.json?.id) {
            result.discord = {
              ok: true,
              id: dRes.json.id,
              username: dRes.json.global_name || dRes.json.username || 'Bot',
            };
            result.inviteUrl = getInviteUrl(dRes.json.id);
          } else {
            result.discord = {
              ok: false,
              error: dRes.json?.message || dRes.error || `HTTP ${dRes.status}`,
            };
          }
        }

        const testAiProvider =
          typeof body.aiProvider === 'string' ? normalizeProvider(body.aiProvider) : config.aiProvider;
        if (testAiProvider === 'openai') {
          const baseRaw =
            typeof body.openaiBaseUrl === 'string' && body.openaiBaseUrl.trim()
              ? body.openaiBaseUrl.trim()
              : config.openaiBaseUrl;
          const key =
            typeof body.openaiApiKey === 'string' && body.openaiApiKey.trim()
              ? body.openaiApiKey.trim()
              : config.openaiApiKey;
          try {
            const base = normalizeBaseUrl(baseRaw);
            const headers = key ? { Authorization: `Bearer ${key}` } : {};
            const aRes = await requestJson('GET', `${base}/models`, headers);
            result.ai =
              aRes.status >= 200 && aRes.status < 300
                ? { ok: true, provider: 'openai', modelCount: Array.isArray(aRes.json?.data) ? aRes.json.data.length : 0 }
                : { ok: false, provider: 'openai', error: aRes.json?.error?.message || aRes.error || `HTTP ${aRes.status}` };
          } catch (e) {
            result.ai = { ok: false, provider: 'openai', error: e.message };
          }
        } else {
          const gKey =
            typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()
              ? body.geminiApiKey.trim()
              : config.geminiApiKey;
          if (gKey) {
            const gRes = await requestJson(
              'GET',
              `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(gKey)}`,
              {}
            );
            result.ai =
              gRes.status >= 200 && gRes.status < 300
                ? { ok: true, provider: 'gemini', modelCount: Array.isArray(gRes.json?.models) ? gRes.json.models.length : 0 }
                : { ok: false, provider: 'gemini', error: gRes.json?.error?.message || gRes.error || `HTTP ${gRes.status}` };
          }
        }
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && u.pathname === '/api/config') {
        const body = await readBody(req, 12 * 1024 * 1024);
        const prevToken = config.discordToken;

        if (typeof body.discordToken === 'string') {
          if (body.clearDiscordToken) config.discordToken = '';
          else if (body.discordToken.trim()) config.discordToken = body.discordToken.trim();
        } else if (body.clearDiscordToken) {
          config.discordToken = '';
        }

        if (typeof body.aiProvider === 'string') {
          config.aiProvider = normalizeProvider(body.aiProvider);
        }

        if (body.clearGeminiKey) config.geminiApiKey = '';
        else if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()) {
          config.geminiApiKey = body.geminiApiKey.trim();
        }
        if (typeof body.geminiModel === 'string' && body.geminiModel.trim()) {
          config.geminiModel = body.geminiModel.trim().slice(0, 120);
        }

        if (body.clearOpenaiKey) config.openaiApiKey = '';
        else if (typeof body.openaiApiKey === 'string' && body.openaiApiKey.trim()) {
          config.openaiApiKey = body.openaiApiKey.trim();
        }
        if (typeof body.openaiBaseUrl === 'string' && body.openaiBaseUrl.trim()) {
          try {
            config.openaiBaseUrl = normalizeBaseUrl(body.openaiBaseUrl);
          } catch (e) {
            return sendJson(res, 400, { ok: false, error: e.message });
          }
        }
        if (typeof body.openaiModel === 'string' && body.openaiModel.trim()) {
          config.openaiModel = body.openaiModel.trim().slice(0, 120);
        }

        if (typeof body.systemPrompt === 'string') {
          const nextPrompt = body.systemPrompt.trim();
          config.systemPrompt = nextPrompt ? nextPrompt.slice(0, 4000) : DEFAULT_SYSTEM_PROMPT;
        }
        if (body.replyMode !== undefined) {
          config.replyMode = normalizeReplyMode(body.replyMode);
        }
        if (body.replyCooldownMs !== undefined) {
          const ms = parseInt(String(body.replyCooldownMs), 10);
          if (Number.isFinite(ms)) config.replyCooldownMs = Math.max(1000, Math.min(300000, ms));
        }

        writeJsonFile(configPath, config);
        pushLog('Settings saved');

        const tokenChanged = config.discordToken !== prevToken;
        if (tokenChanged && options.autoConnect !== false) {
          await reconnectDiscord();
        } else {
          broadcast('state', getPublicState());
        }
        return sendJson(res, 200, { ok: true, config: toPublicConfig(config) });
      }

      if (req.method === 'GET' && u.pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: state\ndata: ${JSON.stringify(getPublicState())}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'POST' && u.pathname === '/api/usage/reset') {
        state.usage = defaultUsage();
        persistUsage();
        broadcast('usage', state.usage);
        pushLog('Usage counters reset');
        return sendJson(res, 200, { ok: true, usage: state.usage });
      }

      if (req.method === 'GET' && u.pathname === '/api/memory') {
        return sendJson(res, 200, memory);
      }

      if (req.method === 'POST' && u.pathname === '/api/memory') {
        const body = await readBody(req, 12 * 1024 * 1024);
        if (body.scope === 'server' && isSnowflake(body.id)) {
          if (body.note) memory.servers[body.id] = String(body.note).slice(0, 500);
          else delete memory.servers[body.id];
        } else if (body.scope === 'channel' && isSnowflake(body.id)) {
          if (body.note) memory.channels[body.id] = String(body.note).slice(0, 500);
          else delete memory.channels[body.id];
        } else if (body.scope === 'user' && isSnowflake(body.id)) {
          if (body.note) {
            memory.users[body.id] = {
              name: String(body.name || '').slice(0, 80),
              note: String(body.note).slice(0, 500),
            };
          } else {
            delete memory.users[body.id];
          }
        } else {
          return sendJson(res, 400, { ok: false, error: 'Invalid scope or Discord snowflake ID' });
        }
        writeJsonFile(memoryPath, memory);
        pushLog(`Saved memory note (${body.scope})`);
        return sendJson(res, 200, { ok: true, memory });
      }

      if (req.method === 'POST' && u.pathname === '/api/focus') {
        const body = await readBody(req, 12 * 1024 * 1024);
        const out = await applyNaturalFocus(body.instruction || '');
        return sendJson(res, out.ok ? 200 : 400, out);
      }

      if (req.method === 'POST' && u.pathname === '/api/toggle') {
        const body = await readBody(req, 12 * 1024 * 1024);
        state.aiEnabled = typeof body.enabled === 'boolean' ? body.enabled : !state.aiEnabled;
        pushLog(`AI auto-reply turned ${state.aiEnabled ? 'ON' : 'OFF'}`);
        setStatus(
          'idle',
          state.aiEnabled ? `Watching ${channelName(state.channelId)}` : 'AI paused — manual mode ready'
        );
        broadcast('toggle', { aiEnabled: state.aiEnabled });
        return sendJson(res, 200, { aiEnabled: state.aiEnabled });
      }

      if (req.method === 'POST' && u.pathname === '/api/channel') {
        const body = await readBody(req, 12 * 1024 * 1024);
        if (!isSnowflake(body.channelId)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid channelId' });
        }
        if (body.channelId !== state.channelId) {
          state.channelId = String(body.channelId);
          const dm = state.dms.find((d) => d.id === state.channelId);
          if (dm) {
            state.guildId = '__dms__';
          } else {
            const owner = state.guilds.find((g) => (g.channels || []).some((c) => c.id === state.channelId));
            if (owner) {
              state.guildId = owner.id;
              state.channels = owner.channels;
            } else if (isSnowflake(body.guildId)) {
              state.guildId = String(body.guildId);
            }
          }
          pushLog(`Switched channel to ${channelName(state.channelId)}`);
          await loadInitialMessages();
        }
        return sendJson(res, 200, { guildId: state.guildId, channelId: state.channelId });
      }

      if (req.method === 'POST' && u.pathname === '/api/send') {
        const body = await readBody(req, 12 * 1024 * 1024);
        const out = await sendDiscordMessage(body.content || '', body.replyTo || null, 'manual', body.stickerIds || []);
        return sendJson(res, out.ok ? 200 : 400, out);
      }

      if (req.method === 'GET' && u.pathname === '/api/guild-assets') {
        const gid = u.searchParams.get('guildId') || state.guildId;
        if (!isSnowflake(gid) || !config.discordToken) {
          return sendJson(res, 200, { emojis: [], stickers: [] });
        }
        const [eRes, sRes] = await Promise.all([
          requestJson('GET', `https://discord.com/api/v10/guilds/${gid}/emojis`, authHeaders()),
          requestJson('GET', `https://discord.com/api/v10/guilds/${gid}/stickers`, authHeaders()),
        ]);
        const emojis = Array.isArray(eRes.json)
          ? eRes.json.filter((e) => e.id && e.name).map((e) => ({
              id: e.id,
              name: e.name,
              animated: Boolean(e.animated),
            }))
          : [];
        const stickers = Array.isArray(sRes.json)
          ? sRes.json.filter((s) => s.id && s.name).map((s) => ({
              id: s.id,
              name: s.name,
              formatType: s.format_type || 1,
            }))
          : [];
        return sendJson(res, 200, { emojis, stickers });
      }

      if (req.method === 'POST' && u.pathname === '/api/upload') {
        if (!config.discordToken || !isSnowflake(state.channelId)) {
          return sendJson(res, 400, { ok: false, error: 'Missing Discord token or valid channel' });
        }
        const body = await readBody(req, 12 * 1024 * 1024);
        const b64 = String(body.dataBase64 || '');
        if (!b64) return sendJson(res, 400, { ok: false, error: 'Empty file data' });
        const filename = String(body.filename || 'file.bin').replace(/[^\w.\-]/g, '_').slice(0, 80);
        const contentType = String(body.contentType || 'application/octet-stream');
        const buf = Buffer.from(b64, 'base64');
        if (buf.length > 8 * 1024 * 1024) {
          return sendJson(res, 413, { ok: false, error: 'File too large (max 8 MB)' });
        }
        const form = new FormData();
        const payload = {};
        if (body.content && String(body.content).trim()) payload.content = String(body.content).trim().slice(0, 2000);
        if (body.replyTo && isSnowflake(body.replyTo)) payload.message_reference = { message_id: String(body.replyTo) };
        form.append('payload_json', JSON.stringify(payload));
        form.append('files[0]', new Blob([buf], { type: contentType }), filename);

        setStatus('sending', `Uploading ${filename}...`);
        const upRes = await fetch(`https://discord.com/api/v10/channels/${state.channelId}/messages`, {
          method: 'POST',
          headers: { Authorization: `Bot ${config.discordToken}` },
          body: form,
        });
        const upJson = await upRes.json().catch(() => null);
        if (upRes.ok && upJson) {
          const fm = formatMsg(upJson, state.botUser?.id || null);
          if (!state.messages.some((x) => x.id === fm.id)) {
            state.messages.push(fm);
            if (state.messages.length > 80) state.messages.shift();
            broadcast('message', fm);
          }
          state.lastId = fm.id;
          state.usage.manualSent += 1;
          persistUsage();
          broadcast('usage', state.usage);
          pushLog(`[upload] Sent ${filename}`);
          setStatus('idle', state.aiEnabled ? `Watching ${channelName(state.channelId)}` : 'AI paused — manual mode ready');
          return sendJson(res, 200, { ok: true, message: fm });
        }
        const errMsg = humanizeDiscordError(upRes.status, upJson?.code, upJson?.message);
        pushLog(`Upload failed (${upRes.status}): ${errMsg}`);
        setStatus('error', errMsg);
        return sendJson(res, 400, { ok: false, error: errMsg });
      }

      if (req.method === 'DELETE' && u.pathname.startsWith('/api/message/')) {
        const msgId = u.pathname.split('/').pop();
        if (!isSnowflake(msgId) || !isSnowflake(state.channelId)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid message or channel ID' });
        }
        const out = await requestJson(
          'DELETE',
          `https://discord.com/api/v10/channels/${state.channelId}/messages/${msgId}`,
          authHeaders()
        );
        if (out.status === 204 || (out.status >= 200 && out.status < 300)) {
          state.messages = state.messages.filter((m) => m.id !== msgId);
          broadcast('delete', { id: msgId });
          pushLog(`Deleted message ${msgId.slice(-6)}`);
          return sendJson(res, 200, { ok: true });
        }
        pushLog(`Delete failed (${out.status})`);
        return sendJson(res, 400, { ok: false, error: `HTTP ${out.status}` });
      }

      if (req.method === 'PATCH' && u.pathname.startsWith('/api/message/')) {
        const msgId = u.pathname.split('/').pop();
        if (!isSnowflake(msgId) || !isSnowflake(state.channelId)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid message or channel ID' });
        }
        const body = await readBody(req, 12 * 1024 * 1024);
        const out = await requestJson(
          'PATCH',
          `https://discord.com/api/v10/channels/${state.channelId}/messages/${msgId}`,
          authHeaders(),
          { content: String(body.content || '').slice(0, 2000) }
        );
        if (out.status >= 200 && out.status < 300 && out.json) {
          const fm = formatMsg(out.json, state.botUser?.id || null);
          const idx = state.messages.findIndex((m) => m.id === msgId);
          if (idx !== -1) state.messages[idx] = fm;
          broadcast('update', fm);
          pushLog(`Edited message ${msgId.slice(-6)}`);
          return sendJson(res, 200, { ok: true, message: fm });
        }
        pushLog(`Edit failed (${out.status})`);
        return sendJson(res, 400, { ok: false, error: `HTTP ${out.status}` });
      }

      if (req.method === 'POST' && u.pathname === '/api/dm') {
        const body = await readBody(req, 12 * 1024 * 1024);
        const userId = String(body.userId || '').trim();
        if (!isSnowflake(userId)) {
          return sendJson(res, 400, { ok: false, error: 'Enter a valid numeric Discord User ID' });
        }
        if (!config.discordToken) {
          return sendJson(res, 400, { ok: false, error: 'Configure your Discord bot token in Settings first' });
        }
        const open = await requestJson(
          'POST',
          'https://discord.com/api/v10/users/@me/channels',
          authHeaders(),
          { recipient_id: userId }
        );
        if (open.status >= 200 && open.status < 300 && open.json?.id) {
          const dmChId = open.json.id;
          const recipient = open.json.recipients?.[0];
          const name = body.userName || recipient?.global_name || recipient?.username || userId;
          if (!state.dms.some((d) => d.id === dmChId)) {
            state.dms.push({ id: dmChId, name, userId });
            writeJsonFile(dmsPath, state.dms);
          }
          state.guildId = '__dms__';
          state.channelId = dmChId;
          await loadInitialMessages();
          let sendErr = null;
          if (body.content && String(body.content).trim()) {
            const sent = await sendDiscordMessage(String(body.content).trim(), null, 'manual');
            if (!sent.ok) sendErr = sent.error;
          }
          broadcast('state', getPublicState());
          return sendJson(res, 200, { ok: !sendErr, channelId: dmChId, name, error: sendErr });
        }
        const errMsg = open.json?.message || open.error || `HTTP ${open.status}`;
        pushLog(`DM open failed (${open.status}): ${errMsg}`);
        return sendJson(res, 400, { ok: false, error: errMsg });
      }

      if (req.method === 'POST' && u.pathname === '/api/vc/join') {
        const body = await readBody(req, 12 * 1024 * 1024);
        const gid = String(body.guildId || state.guildId || '');
        const cid = String(body.channelId || state.channelId || '');
        if (!isSnowflake(gid) || !isSnowflake(cid)) {
          return sendJson(res, 400, { ok: false, error: 'Missing valid guildId or channelId' });
        }
        const ok = await sendVoiceState(gid, cid);
        if (ok) {
          state.voice = { connected: true, guildId: gid, channelId: cid, channelName: channelName(cid) };
          pushLog(`Joined VC: ${state.voice.channelName}`);
          broadcast('voice', state.voice);
        }
        return sendJson(res, ok ? 200 : 500, { ok, voice: state.voice });
      }

      if (req.method === 'POST' && u.pathname === '/api/vc/leave') {
        const gid = state.voice.guildId || state.guildId;
        const ok = await sendVoiceState(gid, null);
        pushLog('Left VC');
        state.voice = { connected: false, guildId: null, channelId: null, channelName: null };
        broadcast('voice', state.voice);
        return sendJson(res, 200, { ok, voice: state.voice });
      }

      if (req.method === 'POST' && u.pathname === '/api/react') {
        const body = await readBody(req, 12 * 1024 * 1024);
        if (!isSnowflake(body.messageId) || !isSnowflake(state.channelId)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid message or channel ID' });
        }
        const emoji = encodeURIComponent(body.emoji || '👍');
        const out = await requestJson(
          'PUT',
          `https://discord.com/api/v10/channels/${state.channelId}/messages/${body.messageId}/reactions/${emoji}/@me`,
          authHeaders()
        );
        if (out.status === 204 || (out.status >= 200 && out.status < 300)) {
          pushLog(`Reacted ${body.emoji || '👍'} on ${String(body.messageId).slice(-6)}`);
          return sendJson(res, 200, { ok: true });
        }
        return sendJson(res, 400, { ok: false, error: `HTTP ${out.status}` });
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      sendJson(res, err.message === 'Request body too large' ? 413 : 500, {
        ok: false,
        error: err.message || 'Internal error',
      });
    }
  });

  let pollTimer = null;
  function startBackground() {
    if (config.discordToken) {
      loadBotIdentity()
        .then(() => (state.botUser ? loadGuildsAndChannels() : null))
        .finally(() => loadInitialMessages());
    }
    if (!pollTimer) {
      pollTimer = setInterval(pollLoop, pollIntervalMs);
      if (typeof pollTimer.unref === 'function') pollTimer.unref();
    }
  }

  function stopBackground() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    resetGateway();
    for (const res of sseClients) {
      try {
        res.end();
      } catch {}
    }
    sseClients.clear();
  }

  return { server, state, config, startBackground, stopBackground, reconnectDiscord };
}

if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1';
  const port = parseInt(process.env.PORT || '4747', 10);
  const app = createApp();
  const bindHost = host === 'localhost' ? '127.0.0.1' : host;
  app.server.listen(port, bindHost, () => {
    console.log(`[BotDesk] listening on http://${bindHost}:${port}`);
    app.startBackground();
  });
  const shutdown = () => {
    app.stopBackground();
    app.server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp, formatMsg, isChannelInFocus, reqJson };
