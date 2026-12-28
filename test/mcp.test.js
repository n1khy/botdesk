'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createApp } = require('../server');

function sendRpc(proc, msg) {
  return new Promise((resolve) => {
    const onData = (chunk) => {
      const lines = chunk.toString().split('\n').filter(Boolean);
      for (const line of lines) {
        const parsed = JSON.parse(line);
        if (parsed.id === msg.id) {
          proc.stdout.off('data', onData);
          resolve(parsed);
          return;
        }
      }
    };
    proc.stdout.on('data', onData);
    proc.stdin.write(`${JSON.stringify(msg)}\n`);
  });
}

test('mcp-server.js responds to initialize, tools/list, and tools/call over stdio', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdesk-mcp-'));
  const app = createApp({
    dataDir: path.join(dir, 'data'),
    envPath: path.join(dir, '.env'),
    processEnv: {},
    autoConnect: false,
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();

  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'mcp-server.js')], {
    env: { ...process.env, BOTDESK_URL: `http://127.0.0.1:${port}` },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  try {
    const init = await sendRpc(proc, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(init.result.serverInfo.name, 'botdesk-mcp');

    const list = await sendRpc(proc, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes('botdesk_health'));
    assert.ok(names.includes('botdesk_send'));
    assert.ok(names.includes('botdesk_toggle_ai'));
    assert.ok(names.includes('botdesk_detect_local_ai'));

    const call = await sendRpc(proc, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'botdesk_health', arguments: {} },
    });
    assert.equal(call.result.isError, false);
    const body = JSON.parse(call.result.content[0].text);
    assert.equal(body.status, 200);
    assert.equal(body.data.ok, true);
  } finally {
    proc.kill();
    app.stopBackground();
    await new Promise((resolve) => app.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
