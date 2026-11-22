import type { ApiModelConfig, ApiProtocol, ApiProviderConfig } from '../types/sinan';

export type ProviderCategory = 'official' | 'cn' | 'gateway' | 'cloud' | 'local';

export interface ProviderPresetSpec {
  id: string;
  category: ProviderCategory;
  name: { zh: string; en: string };
  protocol: ApiProtocol;
  baseUrl: string;
  models: ApiModelConfig[];
  defaultEnabled: boolean;
  seedByDefault: boolean;
}

export const PROVIDER_CATEGORY_LABELS: Record<ProviderCategory | 'all', { zh: string; en: string }> = {
  all: { zh: '全部', en: 'All' },
  official: { zh: '官方直连', en: 'Official' },
  cn: { zh: '国内 / Coding', en: 'CN / Coding' },
  gateway: { zh: '聚合网关', en: 'Gateways' },
  cloud: { zh: '高速推理', en: 'Inference' },
  local: { zh: '本地 / 企业', en: 'Local / Ent' },
};

export const PROVIDER_CATALOG: ProviderPresetSpec[] = [
  /* ---------- Official Global Labs ---------- */
  {
    id: 'prov-deepseek',
    category: 'official',
    name: { zh: 'DeepSeek', en: 'DeepSeek' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-reasoner', supportsReasoning: true },
      { id: 'deepseek-chat', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-anthropic',
    category: 'official',
    name: { zh: 'Anthropic', en: 'Anthropic' },
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com/v1',
    models: [
      { id: 'claude-sonnet-4-5', supportsReasoning: true },
      { id: 'claude-opus-4-1', supportsReasoning: true },
      { id: 'claude-haiku-4-5', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-openai',
    category: 'official',
    name: { zh: 'OpenAI', en: 'OpenAI' },
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-5', supportsReasoning: true },
      { id: 'gpt-4.1', supportsReasoning: false },
      { id: 'o3-mini', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-gemini',
    category: 'official',
    name: { zh: 'Google Gemini', en: 'Google Gemini' },
    protocol: 'gemini-native',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    models: [
      { id: 'gemini-2.5-pro', supportsReasoning: true },
      { id: 'gemini-2.5-flash', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-xai',
    category: 'official',
    name: { zh: 'xAI (Grok)', en: 'xAI (Grok)' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.x.ai/v1',
    models: [
      { id: 'grok-3', supportsReasoning: true },
      { id: 'grok-3-mini', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-mistral',
    category: 'official',
    name: { zh: 'Mistral AI', en: 'Mistral AI' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.mistral.ai/v1',
    models: [
      { id: 'mistral-large-latest', supportsReasoning: false },
      { id: 'codestral-latest', supportsReasoning: false },
      { id: 'magistral-medium-latest', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },

  /* ---------- Domestic Vendors & Coding Plans (Magpie / CC Switch / OpenCode / Pi) ---------- */
  {
    id: 'prov-kimi',
    category: 'cn',
    name: { zh: 'Kimi (Moonshot)', en: 'Kimi (Moonshot)' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: [
      { id: 'kimi-k2-thinking', supportsReasoning: true },
      { id: 'kimi-k2-0905-preview', supportsReasoning: false },
      { id: 'moonshot-v1-auto', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-kimi-coding',
    category: 'cn',
    name: { zh: 'Kimi For Coding', en: 'Kimi For Coding' },
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.kimi.com/coding/v1',
    models: [
      { id: 'kimi-for-coding', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-zhipu',
    category: 'cn',
    name: { zh: '智谱 GLM (Zhipu)', en: 'Zhipu GLM' },
    protocol: 'openai-chat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      { id: 'glm-4.5', supportsReasoning: true },
      { id: 'glm-4.5-air', supportsReasoning: false },
      { id: 'glm-4-plus', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-zhipu-coding',
    category: 'cn',
    name: { zh: '智谱 Coding Plan', en: 'Zhipu Coding Plan' },
    protocol: 'openai-chat',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    models: [
      { id: 'glm-4.5', supportsReasoning: true },
      { id: 'glm-4.5-air', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-zai',
    category: 'cn',
    name: { zh: 'Z.AI (GLM Global)', en: 'Z.AI (GLM Global)' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    models: [
      { id: 'glm-4.5', supportsReasoning: true },
      { id: 'glm-4.5-flash', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-qwen',
    category: 'cn',
    name: { zh: '通义千问 (DashScope)', en: 'Qwen (DashScope)' },
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen3-coder-plus', supportsReasoning: false },
      { id: 'qwen3-max', supportsReasoning: true },
      { id: 'qwen-plus', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-minimax',
    category: 'cn',
    name: { zh: 'MiniMax', en: 'MiniMax' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.minimaxi.com/v1',
    models: [
      { id: 'MiniMax-M3', supportsReasoning: true },
      { id: 'MiniMax-M3.1-Flash', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-volcengine',
    category: 'cn',
    name: { zh: '火山方舟 (Doubao)', en: 'Volcengine Ark (Doubao)' },
    protocol: 'openai-chat',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [
      { id: 'doubao-seed-1-6-thinking', supportsReasoning: true },
      { id: 'doubao-seed-1-6', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-siliconflow',
    category: 'cn',
    name: { zh: '硅基流动 (SiliconFlow)', en: 'SiliconFlow' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: [
      { id: 'deepseek-ai/DeepSeek-R1', supportsReasoning: true },
      { id: 'deepseek-ai/DeepSeek-V3', supportsReasoning: false },
      { id: 'Qwen/Qwen3-Coder-480B-A35B-Instruct', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-modelscope',
    category: 'cn',
    name: { zh: '魔搭 (ModelScope)', en: 'ModelScope' },
    protocol: 'openai-chat',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    models: [
      { id: 'Qwen/Qwen3-Coder-480B-A35B-Instruct', supportsReasoning: false },
      { id: 'deepseek-ai/DeepSeek-R1', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-mimo',
    category: 'cn',
    name: { zh: '小米 MiMo', en: 'Xiaomi MiMo' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    models: [
      { id: 'mimo-v2-flash', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },

  /* ---------- Gateways & Unified Routers (OpenCode / OpenDesign / Pi / Magpie / CC Switch) ---------- */
  {
    id: 'prov-openrouter',
    category: 'gateway',
    name: { zh: 'OpenRouter', en: 'OpenRouter' },
    protocol: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      { id: 'anthropic/claude-sonnet-4.5', supportsReasoning: true },
      { id: 'openai/gpt-5', supportsReasoning: true },
      { id: 'google/gemini-2.5-pro', supportsReasoning: true },
      { id: 'deepseek/deepseek-r1', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-opencode',
    category: 'gateway',
    name: { zh: 'OpenCode Zen', en: 'OpenCode Zen' },
    protocol: 'openai-chat',
    baseUrl: 'https://opencode.ai/zen/v1',
    models: [
      { id: 'claude-sonnet-4-5', supportsReasoning: true },
      { id: 'gpt-5', supportsReasoning: true },
      { id: 'qwen3-coder', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-vercel',
    category: 'gateway',
    name: { zh: 'Vercel AI Gateway', en: 'Vercel AI Gateway' },
    protocol: 'openai-chat',
    baseUrl: 'https://ai-gateway.vercel.sh/v1',
    models: [
      { id: 'anthropic/claude-sonnet-4.5', supportsReasoning: true },
      { id: 'openai/gpt-5', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-huggingface',
    category: 'gateway',
    name: { zh: 'Hugging Face Router', en: 'Hugging Face Router' },
    protocol: 'openai-chat',
    baseUrl: 'https://router.huggingface.co/v1',
    models: [
      { id: 'Qwen/Qwen3-Coder-480B-A35B-Instruct', supportsReasoning: false },
      { id: 'deepseek-ai/DeepSeek-R1', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-nvidia',
    category: 'gateway',
    name: { zh: 'NVIDIA NIM', en: 'NVIDIA NIM' },
    protocol: 'openai-chat',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    models: [
      { id: 'deepseek-ai/deepseek-r1', supportsReasoning: true },
      { id: 'meta/llama-3.3-70b-instruct', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },

  /* ---------- High-Speed Inference Clouds (Pi-AI / OpenCode / Magpie) ---------- */
  {
    id: 'prov-groq',
    category: 'cloud',
    name: { zh: 'Groq', en: 'Groq' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: [
      { id: 'llama-3.3-70b-versatile', supportsReasoning: false },
      { id: 'deepseek-r1-distill-llama-70b', supportsReasoning: true },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-cerebras',
    category: 'cloud',
    name: { zh: 'Cerebras', en: 'Cerebras' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.cerebras.ai/v1',
    models: [
      { id: 'qwen-3-coder-480b', supportsReasoning: false },
      { id: 'llama-3.3-70b', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-together',
    category: 'cloud',
    name: { zh: 'Together AI', en: 'Together AI' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.together.xyz/v1',
    models: [
      { id: 'deepseek-ai/DeepSeek-R1', supportsReasoning: true },
      { id: 'Qwen/Qwen3-235B-A22B-Instruct', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },
  {
    id: 'prov-fireworks',
    category: 'cloud',
    name: { zh: 'Fireworks AI', en: 'Fireworks AI' },
    protocol: 'openai-chat',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    models: [
      { id: 'accounts/fireworks/models/deepseek-r1-0528', supportsReasoning: true },
      { id: 'accounts/fireworks/models/qwen3-coder-480b-a35b-instruct', supportsReasoning: false },
    ],
    defaultEnabled: true,
    seedByDefault: true,
  },

  /* ---------- Local Runners & Enterprise (Magpie / Pi / OpenCode / OpenDesign) ---------- */
  {
    id: 'prov-ollama',
    category: 'local',
    name: { zh: 'Ollama (本地)', en: 'Ollama (Local)' },
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: [
      { id: 'qwen3-coder:latest', supportsReasoning: false },
      { id: 'deepseek-r1:latest', supportsReasoning: true },
    ],
    defaultEnabled: false,
    seedByDefault: true,
  },
  {
    id: 'prov-lmstudio',
    category: 'local',
    name: { zh: 'LM Studio (本地)', en: 'LM Studio (Local)' },
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:1234/v1',
    models: [
      { id: 'local-model', supportsReasoning: false },
    ],
    defaultEnabled: false,
    seedByDefault: true,
  },
  {
    id: 'prov-azure',
    category: 'local',
    name: { zh: 'Azure OpenAI', en: 'Azure OpenAI' },
    protocol: 'openai-chat',
    baseUrl: 'https://YOUR_RESOURCE.openai.azure.com/openai/v1',
    models: [
      { id: 'gpt-4.1', supportsReasoning: false },
      { id: 'o3-mini', supportsReasoning: true },
    ],
    defaultEnabled: false,
    seedByDefault: false,
  },
];

export const DEFAULT_SEEDED_PROVIDERS: ApiProviderConfig[] = PROVIDER_CATALOG
  .filter((spec) => spec.seedByDefault)
  .map((spec) => ({
    id: spec.id,
    name: spec.name.en === spec.name.zh ? spec.name.en : spec.name.zh,
    protocol: spec.protocol,
    baseUrl: spec.baseUrl,
    apiKey: '',
    enabled: spec.defaultEnabled,
    models: spec.models.map((m) => ({ ...m })),
  }));
