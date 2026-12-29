'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createVoiceController } = require('../lib/voice');

test('createVoiceController manages initial state, play guards, stop, and leave safely', () => {
  const events = [];
  const vc = createVoiceController({
    sendGatewayPayload: () => true,
    onStateChange: (s) => events.push(s),
  });

  assert.deepEqual(vc.getState(), {
    connected: false,
    playing: false,
    guildId: null,
    channelId: null,
    nowPlaying: null,
  });

  // Playing before joining should return a clear error
  const res = vc.playBuffer(Buffer.from('fake-audio'), { label: 'test.mp3' });
  assert.equal(res.ok, false);
  assert.match(res.error, /Join a voice channel/i);

  // Dispatching without active adapter is a safe no-op
  assert.doesNotThrow(() => vc.handleGatewayDispatch({ t: 'VOICE_SERVER_UPDATE', d: {} }));

  // Stop & leave when disconnected are idempotent no-ops
  assert.equal(vc.stop(), true);
  assert.equal(vc.leave(), true);
  assert.ok(events.length >= 2);
});
