'use strict';

const { spawn } = require('child_process');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  StreamType,
  NoSubscriberBehavior,
} = require('@discordjs/voice');

function createVoiceController({ sendGatewayPayload, onStateChange } = {}) {
  let connection = null;
  let player = null;
  let adapterMethods = null;
  let activeFfmpeg = null;
  const state = {
    connected: false,
    playing: false,
    guildId: null,
    channelId: null,
    nowPlaying: null,
  };

  function emit() {
    if (typeof onStateChange === 'function') onStateChange({ ...state });
  }

  function killFfmpeg() {
    if (activeFfmpeg) {
      try {
        activeFfmpeg.kill('SIGKILL');
      } catch {}
      activeFfmpeg = null;
    }
  }

  function createAdapterCreator(guildId) {
    return (methods) => {
      adapterMethods = methods;
      return {
        sendPayload(data) {
          if (typeof sendGatewayPayload !== 'function') return false;
          return sendGatewayPayload(data);
        },
        destroy() {
          if (adapterMethods === methods) adapterMethods = null;
        },
      };
    };
  }

  function handleGatewayDispatch(packet) {
    if (!adapterMethods || !packet || !packet.t) return;
    if (packet.t === 'VOICE_SERVER_UPDATE') {
      adapterMethods.onVoiceServerUpdate(packet.d);
    } else if (packet.t === 'VOICE_STATE_UPDATE') {
      adapterMethods.onVoiceStateUpdate(packet.d);
    }
  }

  function join(guildId, channelId) {
    if (!guildId || !channelId) return false;
    leave();
    connection = joinVoiceChannel({
      guildId: String(guildId),
      channelId: String(channelId),
      selfDeaf: false,
      selfMute: false,
      adapterCreator: createAdapterCreator(String(guildId)),
    });
    player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
    });
    player.on(AudioPlayerStatus.Playing, () => {
      state.playing = true;
      emit();
    });
    player.on(AudioPlayerStatus.Idle, () => {
      state.playing = false;
      state.nowPlaying = null;
      killFfmpeg();
      emit();
    });
    player.on('error', () => {
      state.playing = false;
      state.nowPlaying = null;
      killFfmpeg();
      emit();
    });
    connection.subscribe(player);
    state.connected = true;
    state.guildId = String(guildId);
    state.channelId = String(channelId);
    emit();
    return true;
  }

  function playBuffer(buffer, { label = 'audio' } = {}) {
    if (!connection || !player) {
      return { ok: false, error: 'Join a voice channel first.' };
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return { ok: false, error: 'Empty audio buffer.' };
    }
    stop();
    const ff = spawn(
      'ffmpeg',
      ['-i', 'pipe:0', '-f', 's16le', '-ar', '48000', '-ac', '2', '-loglevel', 'error', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    );
    activeFfmpeg = ff;
    ff.on('error', () => {
      if (activeFfmpeg === ff) activeFfmpeg = null;
    });
    ff.stdin.on('error', () => {});
    ff.stdin.end(buffer);

    const resource = createAudioResource(ff.stdout, {
      inputType: StreamType.Raw,
    });
    state.nowPlaying = String(label).slice(0, 80);
    state.playing = true;
    player.play(resource);
    emit();
    return { ok: true, nowPlaying: state.nowPlaying };
  }

  function stop() {
    killFfmpeg();
    if (player) {
      try {
        player.stop(true);
      } catch {}
    }
    state.playing = false;
    state.nowPlaying = null;
    emit();
    return true;
  }

  function leave() {
    stop();
    if (connection) {
      try {
        connection.destroy();
      } catch {}
      connection = null;
    }
    player = null;
    adapterMethods = null;
    state.connected = false;
    state.playing = false;
    state.guildId = null;
    state.channelId = null;
    state.nowPlaying = null;
    emit();
    return true;
  }

  function getState() {
    return { ...state };
  }

  return { join, leave, stop, playBuffer, handleGatewayDispatch, getState };
}

module.exports = { createVoiceController };
