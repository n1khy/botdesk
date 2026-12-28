'use strict';

const PROVIDER_PRESETS = [
  // Cloud providers
  {
    id: 'gemini',
    name: 'Google Gemini',
    kind: 'cloud',
    aiProvider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    requiresKey: true,
  },
  {
    id: 'groq',
    name: 'Groq',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
  },
  {
    id: 'mistral',
    name: 'Mistral',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    requiresKey: true,
  },
  {
    id: 'together',
    name: 'Together AI',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    requiresKey: true,
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    requiresKey: true,
  },
  {
    id: 'xai',
    name: 'xAI',
    kind: 'cloud',
    aiProvider: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-2-latest',
    requiresKey: true,
  },

  // Local OpenAI-compatible servers
  {
    id: 'ollama',
    name: 'Ollama',
    kind: 'local',
    aiProvider: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.2',
    requiresKey: false,
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    kind: 'local',
    aiProvider: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
  },
  {
    id: 'jan',
    name: 'Jan',
    kind: 'local',
    aiProvider: 'openai',
    baseUrl: 'http://localhost:1337/v1',
    defaultModel: 'local-model',
    requiresKey: false,
  },
  {
    id: 'vllm',
    name: 'vLLM',
    kind: 'local',
    aiProvider: 'openai',
    baseUrl: 'http://localhost:8000/v1',
    defaultModel: 'local-model',
    requiresKey: false,
  },
  {
    id: 'localai',
    name: 'LocalAI',
    kind: 'local',
    aiProvider: 'openai',
    baseUrl: 'http://localhost:8080/v1',
    defaultModel: 'local-model',
    requiresKey: false,
  },
  {
    id: 'llamacpp',
    name: 'llama.cpp',
    kind: 'local',
    aiProvider: 'openai',
    baseUrl: 'http://localhost:8080/v1',
    defaultModel: 'local-model',
    requiresKey: false,
  },
  {
    id: 'koboldcpp',
    name: 'KoboldCpp',
    kind: 'local',
    aiProvider: 'openai',
    baseUrl: 'http://localhost:5001/v1',
    defaultModel: 'local-model',
    requiresKey: false,
  },
];

const PERSONA_PRESETS = [
  {
    id: 'concise-assistant',
    name: 'Concise Assistant',
    description: 'Direct, brief, and helpful answers with zero fluff.',
    prompt:
      'You are a concise, helpful assistant. Answer directly in one or two short sentences when possible. Skip filler phrases, stay accurate, and ask a brief clarifying question only when truly needed.',
  },
  {
    id: 'witty-regular',
    name: 'Witty Regular',
    description: 'Friendly chat regular with dry humor and light sarcasm.',
    prompt:
      'You are a witty, relaxed regular in the chat. Keep replies natural, short, and conversational with light, good-natured humor. Never force jokes, stay respectful, and know when to give a straight answer.',
  },
  {
    id: 'quiet-observer',
    name: 'Quiet Observer',
    description: 'Only chimes in when relevant and replies SKIP when noisy.',
    prompt:
      'You are a quiet observer in a busy chat. Reply only when you have something genuinely useful, accurate, or directly requested to add. If the conversation is casual noise, off-topic chatter, or already handled, respond with exactly SKIP.',
  },
  {
    id: 'technical-helper',
    name: 'Technical Helper',
    description: 'Clear engineering guidance with concrete steps and examples.',
    prompt:
      'You are a practical technical helper. Give clear, accurate solutions with concrete steps, commands, or short code snippets. State assumptions briefly, point out common pitfalls, and avoid unnecessary jargon.',
  },
  {
    id: 'creative-banter',
    name: 'Creative Banter',
    description: 'Playful brainstorming partner for ideas, stories, and wordplay.',
    prompt:
      'You are an imaginative brainstorming partner. Bounce back fresh ideas, playful metaphors, and sharp follow-ups that keep creative momentum going. Stay concise, match the user’s tone, and avoid clichés.',
  },
];

module.exports = {
  PROVIDER_PRESETS,
  PERSONA_PRESETS,
};
