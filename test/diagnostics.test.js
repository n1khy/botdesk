'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  humanizeDiscordError,
  normalizeReplyMode,
  shouldAiReply,
} = require('../lib/diagnostics');

describe('humanizeDiscordError', () => {
  it('maps Discord API JSON error codes before HTTP statuses', () => {
    assert.match(humanizeDiscordError(403, 50001, 'Missing Access'), /Missing Access/i);
    assert.match(humanizeDiscordError(403, 50007, 'Cannot send'), /DMs disabled|Cannot send messages/i);
    assert.match(humanizeDiscordError(403, 50013, 'Missing Permissions'), /Missing Permissions/i);
    assert.match(humanizeDiscordError(400, 50035, 'Invalid Form Body'), /Invalid Form Body/i);
    assert.match(humanizeDiscordError(401, 40001, 'Unauthorized'), /Unauthorized|bot token/i);
    assert.match(humanizeDiscordError(400, 40004, 'Disallowed'), /Privileged Gateway Intents|Message Content/i);
  });

  it('maps HTTP statuses when apiCode is absent or unknown', () => {
    assert.match(humanizeDiscordError(401, null, ''), /HTTP 401/);
    assert.match(humanizeDiscordError(403, 99999, ''), /HTTP 403/);
    assert.match(humanizeDiscordError(404, undefined, ''), /HTTP 404/);
    assert.match(humanizeDiscordError(429, null, ''), /HTTP 429|rate limit/i);
  });

  it('handles disallowed intent hint in fallbackMessage', () => {
    assert.match(
      humanizeDiscordError(0, null, 'Used disallowed intent(s)'),
      /Message Content Intent|Privileged Gateway Intents/i
    );
  });

  it('falls back to fallbackMessage, HTTP status, or generic message', () => {
    assert.equal(humanizeDiscordError(500, null, 'Internal glitch'), 'Internal glitch');
    assert.equal(humanizeDiscordError(502, null, '   '), 'Discord API request failed (HTTP 502).');
    assert.equal(humanizeDiscordError(undefined, undefined, undefined), 'Discord API request failed.');
  });
});

describe('normalizeReplyMode', () => {
  it('returns valid modes normalized to lowercase', () => {
    assert.equal(normalizeReplyMode('mentions'), 'mentions');
    assert.equal(normalizeReplyMode('  MENTIONS '), 'mentions');
    assert.equal(normalizeReplyMode('manual'), 'manual');
    assert.equal(normalizeReplyMode('Manual'), 'manual');
    assert.equal(normalizeReplyMode('auto'), 'auto');
  });

  it('defaults to auto for missing or unknown values', () => {
    assert.equal(normalizeReplyMode(undefined), 'auto');
    assert.equal(normalizeReplyMode(null), 'auto');
    assert.equal(normalizeReplyMode(''), 'auto');
    assert.equal(normalizeReplyMode('unknown'), 'auto');
  });
});

describe('shouldAiReply', () => {
  const botId = '123456';

  it('returns false in manual mode', () => {
    assert.equal(
      shouldAiReply({ replyMode: 'manual', msg: { content: 'hello <@123456>', author: { id: 'u1' } }, botId }),
      false
    );
  });

  it('returns false for missing message, bot authors, and self messages', () => {
    assert.equal(shouldAiReply({ replyMode: 'auto', msg: null, botId }), false);
    assert.equal(shouldAiReply({ replyMode: 'auto', msg: { content: 'hi', author: { id: 'b2', bot: true } }, botId }), false);
    assert.equal(shouldAiReply({ replyMode: 'auto', msg: { content: 'hi', author: { id: botId, bot: false } }, botId }), false);
  });

  it('in auto mode requires non-empty trimmed content', () => {
    assert.equal(shouldAiReply({ replyMode: 'auto', msg: { content: '   ', author: { id: 'u1' } }, botId }), false);
    assert.equal(shouldAiReply({ replyMode: 'auto', msg: { content: 'hi there', author: { id: 'u1' } }, botId }), true);
    assert.equal(shouldAiReply({ replyMode: undefined, msg: { content: 'hi', author: { id: 'u1' } }, botId }), true);
  });

  it('in mentions mode matches <@botId>, <@!botId>, replies, and mentions shapes', () => {
    assert.equal(shouldAiReply({ replyMode: 'mentions', msg: { content: 'plain msg', author: { id: 'u1' } }, botId }), false);
    assert.equal(shouldAiReply({ replyMode: 'mentions', msg: { content: 'yo <@123456>', author: { id: 'u1' } }, botId }), true);
    assert.equal(shouldAiReply({ replyMode: 'mentions', msg: { content: 'yo <@!123456>', author: { id: 'u1' } }, botId }), true);
    assert.equal(
      shouldAiReply({
        replyMode: 'mentions',
        msg: { content: 'thanks', author: { id: 'u1' }, referenced_message: { author: { id: botId } } },
        botId,
      }),
      true
    );
    assert.equal(
      shouldAiReply({
        replyMode: 'mentions',
        msg: { content: 'hey', author: { id: 'u1' }, mentions: [{ id: botId }] },
        botId,
      }),
      true
    );
    assert.equal(
      shouldAiReply({
        replyMode: 'mentions',
        msg: { content: 'hey', author: { id: 'u1' }, mentions: { [botId]: true } },
        botId,
      }),
      true
    );
    assert.equal(
      shouldAiReply({
        replyMode: 'mentions',
        msg: { content: 'hey', author: { id: 'u1' }, mentions: { users: new Set([botId]) } },
        botId,
      }),
      true
    );
    assert.equal(
      shouldAiReply({ replyMode: 'mentions', msg: { content: 'hey <@123456>', author: { id: 'u1' } }, botId: '' }),
      false
    );
  });
});
