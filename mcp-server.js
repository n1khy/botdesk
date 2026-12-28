#!/usr/bin/env node
'use strict';

const readline = require('readline');

const BASE_URL = (process.env.BOTDESK_URL || 'http://127.0.0.1:4747').replace(/\/+$/, '');
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'botdesk_health',
    description: 'Check BotDesk server, Discord connection, AI readiness, and voice status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'botdesk_state',
    description: 'Get the current BotDesk state including servers, active channel, DMs, AI toggle, and recent messages.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'botdesk_send',
    description: 'Send a Discord message as the connected bot in the active channel.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Message text (max 2000 chars)' },
        replyTo: { type: 'string', description: 'Optional Discord message ID to reply to' },
      },
      required: ['content'],
      additionalProperties: false,
    },
  },
  {
    name: 'botdesk_toggle_ai',
    description: 'Enable or disable BotDesk AI auto-reply.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'true to enable, false to pause; omit to toggle' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'botdesk_focus',
    description: 'Restrict or switch BotDesk AI focus with a natural-language instruction, or pass "clear".',
    inputSchema: {
      type: 'object',
      properties: {
        instruction: { type: 'string', description: 'e.g. "only general" or "clear"' },
      },
      required: ['instruction'],
      additionalProperties: false,
    },
  },
  {
    name: 'botdesk_memory_save',
    description: 'Save or clear a local context memory note for a server, channel, or user.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['server', 'channel', 'user'] },
        id: { type: 'string', description: 'Discord snowflake ID' },
        note: { type: 'string', description: 'Note text (empty string deletes)' },
        name: { type: 'string', description: 'Optional display name for user scope' },
      },
      required: ['scope', 'id', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'botdesk_detect_local_ai',
    description: 'Scan localhost for running Ollama, LM Studio, Jan, vLLM, LocalAI, llama.cpp, or KoboldCpp servers.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

async function callApi(method, apiPath, body) {
  const res = await fetch(`${BASE_URL}${apiPath}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: json };
}

async function runTool(name, args = {}) {
  switch (name) {
    case 'botdesk_health':
      return callApi('GET', '/api/health');
    case 'botdesk_state':
      return callApi('GET', '/api/state');
    case 'botdesk_send':
      return callApi('POST', '/api/send', { content: args.content, replyTo: args.replyTo || null });
    case 'botdesk_toggle_ai':
      return callApi('POST', '/api/toggle', typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {});
    case 'botdesk_focus':
      return callApi('POST', '/api/focus', { instruction: args.instruction });
    case 'botdesk_memory_save':
      return callApi('POST', '/api/memory', {
        scope: args.scope,
        id: args.id,
        note: args.note,
        name: args.name || '',
      });
    case 'botdesk_detect_local_ai':
      return callApi('GET', '/api/detect-local');
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function writeMessage(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function handleRequest(msg) {
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return writeMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'botdesk-mcp', version: '1.0.0' },
      },
    });
  }
  if (method === 'notifications/initialized') {
    return;
  }
  if (method === 'ping') {
    return writeMessage({ jsonrpc: '2.0', id, result: {} });
  }
  if (method === 'tools/list') {
    return writeMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }
  if (method === 'tools/call') {
    try {
      const out = await runTool(params?.name, params?.arguments || {});
      return writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          isError: !out.ok,
        },
      });
    } catch (err) {
      return writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: err.message || String(err) }],
          isError: true,
        },
      });
    }
  }
  if (id !== undefined) {
    writeMessage({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    handleRequest(parsed).catch(() => {});
  } catch {}
});
