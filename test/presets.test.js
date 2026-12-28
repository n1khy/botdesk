'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PROVIDER_PRESETS, PERSONA_PRESETS } = require('../lib/presets');

test('PROVIDER_PRESETS has unique IDs and expected cloud/local entries', () => {
  assert.ok(Array.isArray(PROVIDER_PRESETS));
  const ids = PROVIDER_PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'provider preset IDs must be unique');

  const expectedCloud = [
    'gemini',
    'openai',
    'openrouter',
    'groq',
    'deepseek',
    'mistral',
    'together',
    'fireworks',
    'xai',
  ];
  const expectedLocal = [
    'ollama',
    'lmstudio',
    'jan',
    'vllm',
    'localai',
    'llamacpp',
    'koboldcpp',
  ];

  for (const id of [...expectedCloud, ...expectedLocal]) {
    assert.ok(ids.includes(id), `missing provider preset: ${id}`);
  }
});

test('PROVIDER_PRESETS entries have valid fields, URLs, and requiresKey flags', () => {
  for (const preset of PROVIDER_PRESETS) {
    assert.ok(preset.id && typeof preset.id === 'string');
    assert.ok(preset.name && typeof preset.name === 'string');
    assert.ok(preset.kind === 'cloud' || preset.kind === 'local');
    assert.ok(preset.aiProvider === 'gemini' || preset.aiProvider === 'openai');
    assert.ok(preset.defaultModel && typeof preset.defaultModel === 'string');
    assert.equal(typeof preset.requiresKey, 'boolean');

    if (preset.kind === 'cloud') {
      assert.equal(preset.requiresKey, true, `cloud preset ${preset.id} must require a key`);
    } else {
      assert.equal(preset.requiresKey, false, `local preset ${preset.id} must not require a key`);
    }

    if (preset.aiProvider === 'openai') {
      const parsed = new URL(preset.baseUrl);
      assert.ok(
        parsed.protocol === 'http:' || parsed.protocol === 'https:',
        `preset ${preset.id} must use http or https URL`
      );
    }
  }
});

test('PERSONA_PRESETS has 5 unique entries with non-empty prompts', () => {
  assert.ok(Array.isArray(PERSONA_PRESETS));
  assert.equal(PERSONA_PRESETS.length, 5);

  const ids = PERSONA_PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'persona preset IDs must be unique');

  for (const id of [
    'concise-assistant',
    'witty-regular',
    'quiet-observer',
    'technical-helper',
    'creative-banter',
  ]) {
    assert.ok(ids.includes(id), `missing persona preset: ${id}`);
  }

  for (const persona of PERSONA_PRESETS) {
    assert.ok(persona.name && typeof persona.name === 'string');
    assert.ok(persona.description && typeof persona.description === 'string');
    assert.ok(typeof persona.prompt === 'string' && persona.prompt.trim().length > 0);
  }
});
