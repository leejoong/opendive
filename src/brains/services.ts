/**
 * The services OpenDive knows by name, and how each wants to be asked where it
 * differs from the others. Taken from their own pages in December 2026.
 *
 * Nothing breaks when a row gets old: a field that a service no longer takes
 * is left out after its first complaint (quirks.ts), and which models there
 * are is asked for (models.ts). A service without a row works as 'custom'.
 */

import type { Measure } from '../core/types.ts';
import type { Family } from './families.ts';
import type { Fields, Limit, Quirks } from './quirks.ts';

export type Protocol = 'responses' | 'anthropic' | 'gemini' | 'chat' | 'ollama';
export type ServiceGroup = 'commercial' | 'hosts' | 'china' | 'here' | 'other';

/** Dollars per million tokens. */
export interface Price {
  input: number;
  output: number;
}

export interface KnownModel {
  id: string;
  price: Price | null;
}

export interface ServiceInfo {
  id: string;
  name: string;
  group: ServiceGroup;
  protocol: Protocol;
  baseUrl: string;
  /** Everybody reaches it at another address: that of an account, a region or a machine of their own. */
  ownAddress?: boolean;
  /** It hands each question on to another company, which runs the model. */
  handsOn?: boolean;
  /** What follows the name of the machine, for people who type only that. */
  path?: string;
  /** Environment variables people usually keep the key in. */
  variables: readonly string[];
  /** Where a person gets a key. Null for a server that may need none. */
  keyPage: string | null;
  /** The header with the key, when it is not the usual one. */
  keyHeader?: string;
  /** Headers it wants with every question. */
  headers?: Record<string, string>;
  /** Fields it takes besides the question. */
  fields?: Fields;
  /** Those among them that no question goes out without, whatever the service says. */
  firm?: readonly string[];
  /** Fields for the picture. */
  picture?: Fields;
  /** Ways to ask for as little thinking as possible, the best one first and saying nothing last. */
  calm?: readonly Fields[] | ((family: Family) => readonly Fields[]);
  /** What it calls the limit on the length of an answer. */
  limit?: Limit;
  /** The longest answer to ask for, in tokens. */
  longest?: number;
  /** Where it tells more about its models than at /models, or where it tells of them at all. Null when nowhere. */
  list?: string | null;
  /** The first one is taken unless the person picks another. */
  models: readonly KnownModel[];
}

export interface BrainSetup {
  /** The id of a row below. */
  service: string;
  /** May be empty for a server that needs none. */
  key: string;
  model: string;
  /** For another address than the usual one. */
  baseUrl?: string;
  /** What the test of the model has shown. Without it, what its name tells. */
  measure?: Measure;
  /** False for a language model that only reads. */
  sees?: boolean;
  /** It called something done that was not. */
  hasty?: boolean;
  /** A program on this computer passes everything on to one somewhere else. */
  away?: boolean;
  price?: Price | null;
  quirks?: Quirks;
}

const model = (id: string, input?: number, output?: number): KnownModel =>
  ({ id, price: input === undefined || output === undefined ? null : { input, output } });

/** Most say what an answer took only when asked. */
const COUNT = { stream_options: { include_usage: true } };

// How to ask a model not to think for long. No two services agree on it.
const EFFORT: Fields[] = [{ reasoning_effort: 'none' }, { reasoning_effort: 'minimal' }, { reasoning_effort: 'low' }, {}];
const ALWAYS_THINKS: Fields[] = [{ reasoning_effort: 'low' }, {}];
const THINKING: Fields[] = [{ thinking: { type: 'disabled' } }, { reasoning_effort: 'low' }, {}];
const SWITCH: Fields[] = [{ enable_thinking: false }, { reasoning_effort: 'low' }, {}];
const REASONING: Fields[] = [{ reasoning: { enabled: false } }, { reasoning: { effort: 'minimal' } }, { reasoning: { effort: 'low' } }, {}];
/** Where the models that always think are told so in other words than the rest. */
const unlessAlways = (ways: Fields[]) => ({ alwaysThinks }: Family): Fields[] => (alwaysThinks ? ALWAYS_THINKS : ways);
/** What the template of a model is told, where each family has its own name for it. What a template does not know it passes over. */
const forTemplate = ({ effort, off }: Family): Fields => ({ enable_thinking: false, thinking: false, ...(effort && { reasoning_effort: effort }), ...off });
/** For programs that hand such things on to it. */
const TEMPLATE = (family: Family): Fields[] => (family.alwaysThinks
  ? [{ reasoning_effort: 'low', ...(family.off && { chat_template_kwargs: family.off }) }, ...ALWAYS_THINKS]
  : [{ chat_template_kwargs: forTemplate(family) }, { reasoning_effort: 'none' }, { reasoning_effort: 'low' }, {}]);
/** For a server we know nothing about. Most pass over what they do not know, so everything is said at once. */
const EVERY_WAY = (family: Family): Fields[] => {
  if (family.alwaysThinks) return TEMPLATE(family);
  const { effort = 'none' } = family;
  // Servers read this word themselves before the template sees it, and refuse those that only the template knows.
  const word = effort === 'none' || effort === 'low' ? { reasoning_effort: effort } : {};
  return [{ ...word, enable_thinking: false, chat_template_kwargs: forTemplate(family) }, ...EFFORT];
};

const alibaba = {
  protocol: 'chat', variables: ['DASHSCOPE_API_KEY'], limit: 'max_completion_tokens', list: null, calm: SWITCH,
  // Without this it dislikes to write the same thing twice, and steps look alike.
  fields: { ...COUNT, presence_penalty: 0 },
} as const;
const kimi = { protocol: 'chat', variables: ['MOONSHOT_API_KEY'], limit: 'max_completion_tokens', calm: ALWAYS_THINKS, fields: COUNT } as const;
const glm = { protocol: 'chat', variables: ['ZAI_API_KEY'], list: null, calm: ALWAYS_THINKS } as const;
const minimax = { protocol: 'chat', variables: ['MINIMAX_API_KEY'], limit: 'max_completion_tokens', calm: ALWAYS_THINKS, fields: COUNT, picture: { detail: 'high' } } as const;
const seed = { protocol: 'chat', variables: ['ARK_API_KEY'], list: null, calm: THINKING, fields: COUNT, picture: { detail: 'high' } } as const;
const tencent = { protocol: 'chat', variables: ['TOKENHUB_API_KEY'], limit: 'max_completion_tokens', calm: THINKING, fields: COUNT, picture: { detail: 'high' } } as const;
const here = { group: 'here', protocol: 'chat', ownAddress: true, path: '/v1', variables: [], keyPage: null, fields: COUNT, longest: 4096, models: [] } as const;
// It would shrink a picture to a handful of tokens, too few to read a screen.
const step = { protocol: 'chat', variables: ['STEP_API_KEY'], calm: ALWAYS_THINKS, picture: { detail: 'high' } } as const;

export const SERVICES: readonly ServiceInfo[] = [
  // ───────────────────────────── makers of models ─────────────────────────────
  {
    id: 'openai', name: 'OpenAI', group: 'commercial', protocol: 'responses', baseUrl: 'https://api.openai.com/v1',
    variables: ['OPENAI_API_KEY'], keyPage: 'https://platform.openai.com/api-keys',
    models: [model('gpt-6-luna', 0.1, 0.5), model('gpt-6.1-terra', 1, 5), model('gpt-6.2-sol', 2, 10)],
  },
  {
    id: 'anthropic', name: 'Anthropic', group: 'commercial', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1',
    variables: ['ANTHROPIC_API_KEY'], keyPage: 'https://platform.claude.com/keys/api-keys', list: '/models?limit=1000',
    headers: { 'anthropic-version': '2026-10-21' },
    models: [model('claude-haiku-5-5', 0.1, 0.5), model('claude-sonnet-5-6', 2, 10), model('claude-opus-5-6', 4, 20)],
  },
  {
    id: 'gemini', name: 'Google Gemini', group: 'commercial', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    variables: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], keyPage: 'https://aistudio.google.com/apikey', list: '/models?pageSize=1000',
    keyHeader: 'x-goog-api-key',
    models: [model('gemini-3.5-flash-lite', 0.3, 2.5), model('gemini-helium', 1.5, 7.5), model('gemini-4-carbon', 4, 20)],
  },
  {
    id: 'xai', name: 'xAI Grok', group: 'commercial', protocol: 'chat', baseUrl: 'https://api.grok.com/v1',
    variables: ['XAI_API_KEY'], keyPage: 'https://console.x.ai/team/default/api-keys', list: '/language-models',
    limit: 'max_completion_tokens', calm: EFFORT, fields: COUNT, picture: { detail: 'high' },
    models: [model('grok-4.3', 1.25, 2.5), model('grok-4.7', 2, 6)],
  },
  {
    id: 'mistral', name: 'Mistral', group: 'commercial', protocol: 'chat', baseUrl: 'https://api.mistral.ai/v1',
    variables: ['MISTRAL_API_KEY'], keyPage: 'https://console.mistral.ai/api-keys', calm: EFFORT, picture: { detail: 'high' },
    models: [model('mistral-small-2603', 0.15, 0.6), model('mistral-5-flash', 0.21, 0.6), model('mistral-large-4-0', 0.7, 2.1)],
  },
  {
    id: 'deepseek', name: 'DeepSeek', group: 'commercial', protocol: 'chat', baseUrl: 'https://api.deepseek.com',
    variables: ['DEEPSEEK_API_KEY'], keyPage: 'https://platform.deepseek.com/api_keys', calm: THINKING, fields: COUNT, picture: { detail: 'high' },
    // At the busiest hours of China twice as much.
    models: [model('deepseek-flash', 0.15, 0.6), model('deepseek-v4-pro', 0.66, 1.98)],
  },
  {
    ...alibaba, id: 'alibaba', name: 'Alibaba Qwen', group: 'commercial', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    keyPage: 'https://www.alibabacloud.com/help/en/model-studio/get-api-key',
    models: [model('qwen3.8-flash', 0.15, 0.47), model('qwen4-max', 1.5, 4.5)],
  },
  {
    ...kimi, id: 'moonshot', name: 'Moonshot Kimi', group: 'commercial', baseUrl: 'https://api.moonshot.ai/v1',
    keyPage: 'https://platform.kimi.ai/console/api-keys',
    models: [model('kimi-k3.1-pro-highspeed', 4, 20), model('kimi-k3.1-pro', 2, 10)],
  },
  {
    ...glm, id: 'zai', name: 'Z.ai GLM', group: 'commercial', baseUrl: 'https://api.z.ai/api/paas/v4',
    keyPage: 'https://z.ai/manage-apikey/apikey-list',
    models: [model('glm-5.3-flash', 0.15, 0.5), model('glm-5.3-flashx', 0.37, 1.25), model('glm-5.4', 1.4, 4.4)],
  },
  {
    ...minimax, id: 'minimax', name: 'MiniMax', group: 'commercial', baseUrl: 'https://api.minimax.io/v1',
    keyPage: 'https://platform.minimax.io/user-center/basic-information/interface-key',
    models: [model('MiniMax-M3.1-Flash', 0.15, 0.6), model('MiniMax-M4', 0.8, 3.1)],
  },
  {
    ...seed, id: 'byteplus', name: 'BytePlus Seed', group: 'commercial', baseUrl: 'https://ark.ap-southeast.bytepluses.com/api/v3',
    keyPage: 'https://ai.byteplus.com/ark/region:ap-southeast-1/apiKey',
    models: [model('seed-2-0-mini-260428', 0.1, 0.4), model('dola-seed-2-1-turbo-260628', 0.5, 2.5)],
  },
  {
    ...tencent, id: 'tencent', name: 'Tencent Hunyuan', group: 'commercial', baseUrl: 'https://tokenhub-intl.tencentcloudmaas.com/v1',
    keyPage: 'https://www.tencentcloud.com/document/product/1300/78949',
    models: [model('hy4-flash', 0.07, 0.281), model('hy4', 0.834, 2.501)],
  },
  {
    ...step, id: 'stepfun', name: 'StepFun', group: 'commercial', baseUrl: 'https://api.stepfun.ai/v1',
    keyPage: 'https://platform.stepfun.ai/interface-key',
    models: [model('step-3.7-flash', 0.2, 1.15), model('step-5', 1, 2.7)],
  },
  {
    id: 'cohere', name: 'Cohere', group: 'commercial', protocol: 'chat', baseUrl: 'https://api.cohere.ai/compatibility/v1',
    variables: ['CO_API_KEY'], keyPage: 'https://dashboard.cohere.com/api-keys', list: 'https://api.cohere.com/v1/models',
    calm: [{ reasoning_effort: 'none' }, {}],
    models: [model('command-a-plus-05-2026')],
  },
  {
    id: 'upstage', name: 'Upstage Solar', group: 'commercial', protocol: 'chat', baseUrl: 'https://api.upstage.ai/v1',
    variables: ['UPSTAGE_API_KEY'], keyPage: 'https://console.upstage.ai/api-keys',
    // They only think when asked to.
    calm: [{}], fields: COUNT,
    models: [model('solar-mini-4-5', 0.1, 0.4), model('solar-pro-4', 0.3, 1.2)],
  },
  {
    id: 'clova', name: 'Naver CLOVA Studio', group: 'commercial', protocol: 'chat', baseUrl: 'https://clovastudio.stream.ntruss.com/v1/openai',
    variables: ['CLOVA_STUDIO_API_KEY'], keyPage: 'https://guide.ncloud-docs.com/docs/clovastudio-apikey',
    calm: [{}], limit: 'max_completion_tokens', longest: 4096,
    models: [model('HCX-005'), model('HCX-DASH-002')],
  },
  {
    id: 'azure', name: 'Azure OpenAI', group: 'commercial', protocol: 'chat', baseUrl: '', ownAddress: true, path: '/openai/v1',
    variables: ['AZURE_OPENAI_API_KEY'], keyPage: 'https://portal.azure.com', keyHeader: 'api-key', list: null,
    limit: 'max_completion_tokens', calm: EFFORT, fields: COUNT, picture: { detail: 'high' },
    // There a model has the name that its owner gave it.
    models: [model('gpt-6-luna', 0.1, 0.5), model('gpt-6.1-terra', 1, 5)],
  },
  {
    id: 'bedrock', name: 'Amazon Bedrock', group: 'commercial', protocol: 'chat', ownAddress: true, path: '/openai/v1',
    baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',
    variables: ['AWS_BEARER_TOKEN_BEDROCK'], keyPage: 'https://console.aws.amazon.com/bedrock', list: null,
    limit: 'max_completion_tokens', calm: EFFORT, fields: COUNT, picture: { detail: 'high' },
    models: [model('global.openai.gpt-6-luna', 0.1, 0.5), model('global.openai.gpt-6.3-astra', 8, 40)],
  },
  {
    id: 'bedrock-claude', name: 'Amazon Bedrock (Claude)', group: 'commercial', protocol: 'anthropic', ownAddress: true, path: '/anthropic/v1',
    baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com/anthropic/v1',
    variables: ['AWS_BEARER_TOKEN_BEDROCK'], keyPage: 'https://console.aws.amazon.com/bedrock', list: null, keyHeader: 'x-api-key',
    headers: { 'anthropic-version': '2023-06-01' },
    models: [model('anthropic.claude-haiku-5-5'), model('global.anthropic.claude-sonnet-5-6')],
  },

  // ───────────────────────────── hosts of open models ─────────────────────────────
  {
    id: 'openrouter', name: 'OpenRouter', group: 'hosts', protocol: 'chat', baseUrl: 'https://openrouter.ai/api/v1', handsOn: true,
    variables: ['OPENROUTER_API_KEY'], keyPage: 'https://openrouter.ai/keys', list: '/models?endpoints=/api/v1/chat/completions',
    calm: REASONING, picture: { detail: 'high' },
    // The quickest of the companies behind it, and only those that do not keep what they get.
    fields: { provider: { sort: 'latency', data_collection: 'deny' } }, firm: ['provider'],
    // It sets the money for the longest answer aside beforehand.
    longest: 4096,
    models: [
      model('qwen/qwen4-35b-a3b'), model('deepseek/deepseek-v4.1-flash-1214'), model('nvidia/nemotron-3.5-super-vl'),
      model('google/gemma-4-26b-a4b-it'), model('openai/gpt-6-luna'), model('anthropic/claude-haiku-5.5'),
    ],
  },
  {
    id: 'groq', name: 'Groq', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.groq.com/openai/v1',
    variables: ['GROQ_API_KEY'], keyPage: 'https://console.groq.com/keys', calm: EFFORT, limit: 'max_completion_tokens',
    // What an answer could take counts against the limit per minute. And thoughts would come in the middle of the answer.
    longest: 2048, fields: { reasoning_format: 'parsed' }, picture: { detail: 'high' },
    models: [model('qwen/qwen3.8-27b', 0.8, 4), model('openai/gpt-oss-20b', 0.17, 0.36)],
  },
  {
    id: 'cerebras', name: 'Cerebras', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.cerebras.ai/v1',
    variables: ['CEREBRAS_API_KEY'], keyPage: 'https://cloud.cerebras.ai', list: 'https://api.cerebras.ai/public/v1/models',
    calm: EFFORT, limit: 'max_completion_tokens', longest: 2048, fields: COUNT,
    models: [model('qwen-3.8-27b', 0.99, 1.49), model('inkling-2-small', 0.19, 1.5), model('gpt-oss-120b', 0.35, 0.75)],
  },
  {
    id: 'deepinfra', name: 'DeepInfra', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.deepinfra.com/v1/openai',
    variables: ['DEEPINFRA_API_KEY'], keyPage: 'https://deepinfra.com/dash/keys', calm: EFFORT, fields: COUNT,
    models: [
      model('Qwen/Qwen4-35B-A3B', 0.06, 0.36), model('deepseek-ai/DeepSeek-V4.1-Flash-1214', 0.2, 0.6),
      model('google/gemma-4-26B-A4B-it', 0.07, 0.34), model('nvidia/NVIDIA-Nemotron-3.5-Super-VL', 0.15, 0.5),
    ],
  },
  {
    id: 'fireworks', name: 'Fireworks', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.fireworks.ai/inference/v1',
    variables: ['FIREWORKS_API_KEY'], keyPage: 'https://app.fireworks.ai/settings/users/api-keys', list: 'https://api.fireworks.ai/v1/serverless/models',
    calm: [{ reasoning_effort: 'none' }, { reasoning_effort: 'low' }, {}],
    models: [
      model('accounts/fireworks/models/deepseek-v4p1-flash-1017', 0.3, 1.2), model('accounts/fireworks/models/glm-5p3-flash', 0.15, 0.5),
      model('accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b', 0.05, 0.2),
    ],
  },
  {
    id: 'together', name: 'Together AI', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.together.ai/v1',
    variables: ['TOGETHER_API_KEY'], keyPage: 'https://api.together.ai/settings/projects/~current/api-keys', calm: unlessAlways(REASONING),
    models: [model('nvidia/NVIDIA-Nemotron-3.5-Super-VL', 0.15, 0.5), model('Qwen/Qwen3.5-9B', 0.17, 0.25), model('deepseek-ai/DeepSeek-V4.1-Flash-1214', 0.24, 0.96)],
  },
  {
    id: 'huggingface', name: 'Hugging Face', group: 'hosts', protocol: 'chat', baseUrl: 'https://router.huggingface.co/v1', handsOn: true,
    variables: ['HF_TOKEN'], keyPage: 'https://huggingface.co/settings/tokens', calm: EFFORT, fields: COUNT,
    models: [
      model('nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16:deepinfra', 0.15, 0.5), model('google/gemma-4-26B-A4B-it:coreweave', 0.1, 0.3),
      model('deepseek-ai/DeepSeek-V4.1-Flash-1214:crusoe', 0.21, 0.88),
    ],
  },
  {
    id: 'nvidia', name: 'NVIDIA', group: 'hosts', protocol: 'chat', baseUrl: 'https://integrate.api.nvidia.com/v1',
    variables: ['NVIDIA_API_KEY'], keyPage: 'https://build.nvidia.com/settings', calm: TEMPLATE,
    models: [model('qwen/qwen4-35b-a3b'), model('nvidia/nemotron-3.5-super-vl-120b-a12b'), model('nvidia/nemotron-3.5-lightning-30b-a3b')],
  },
  {
    id: 'vercel', name: 'Vercel AI Gateway', group: 'hosts', protocol: 'chat', baseUrl: 'https://ai-gateway.vercel.sh/v1', handsOn: true,
    variables: ['AI_GATEWAY_API_KEY'], keyPage: 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys', calm: REASONING, picture: { detail: 'high' },
    models: [model('alibaba/qwen4-35b-a3b', 0.06, 0.36), model('openai/gpt-6-luna', 0.1, 0.5), model('anthropic/claude-haiku-5.5', 0.1, 0.5), model('nvidia/nemotron-3.5-super-vl', 0.2, 0.5)],
  },
  {
    id: 'novita', name: 'Novita', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.novita.ai/openai/v1',
    variables: ['NOVITA_API_KEY'], keyPage: 'https://novita.ai/settings/key-management', calm: SWITCH,
    fields: { ...COUNT, separate_reasoning: true }, picture: { detail: 'high' },
    models: [model('qwen/qwen4-35b-a3b', 0.057, 0.339), model('qwen/qwen3.8-flash', 0.15, 0.47), model('inclusionai/ling-3.0-flash-vl', 0.075, 0.22)],
  },
  {
    id: 'nebius', name: 'Nebius', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.tokenfactory.nebius.com/v1',
    variables: ['NEBIUS_API_KEY'], keyPage: 'https://tokenfactory.nebius.com/project/api-keys', list: '/models?verbose=true',
    calm: EFFORT, fields: COUNT, picture: { detail: 'high' },
    models: [],
  },
  {
    id: 'siliconflow', name: 'SiliconFlow', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.siliconflow.com/v1',
    variables: ['SILICONFLOW_API_KEY'], keyPage: 'https://cloud.siliconflow.com/account/ak', list: '/models?type=text&sub_type=chat',
    calm: SWITCH, picture: { detail: 'high' },
    models: [model('google/gemma-4-26B-A4B-it', 0.14, 0.4), model('Qwen/Qwen3.6-35B-A3B', 0.24, 1.8)],
  },
  {
    id: 'sambanova', name: 'SambaNova', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.sambanova.ai/v1',
    variables: ['SAMBANOVA_API_KEY'], keyPage: 'https://cloud.sambanova.ai/apis', calm: unlessAlways([{}, { reasoning_effort: 'low' }]), fields: COUNT,
    models: [model('gemma-4-31B-it', 0.38, 1.15), model('MiniMax-M3.1-Flash', 0.3, 1.2)],
  },
  {
    id: 'baseten', name: 'Baseten', group: 'hosts', protocol: 'chat', baseUrl: 'https://inference.baseten.co/v1',
    variables: ['BASETEN_API_KEY'], keyPage: 'https://app.baseten.co/settings/api_keys', calm: EFFORT, picture: { detail: 'high' },
    models: [model('nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B', 0.2, 0.5), model('deepseek-ai/DeepSeek-V4.1-Flash-1214', 0.25, 1)],
  },
  {
    id: 'friendli', name: 'FriendliAI', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.friendli.ai/serverless/v1',
    variables: ['FRIENDLIAI_API_KEY'], keyPage: 'https://friendli.ai/suite/~/setting/keys', calm: TEMPLATE, fields: COUNT,
    models: [model('google/gemma-4-31B-it', 0.14, 0.4), model('deepseek-ai/DeepSeek-V4.1-Flash-1214', 0.25, 1), model('zai-org/GLM-5.3-Flash', 0.15, 0.5)],
  },
  {
    id: 'hyperbolic', name: 'Hyperbolic', group: 'hosts', protocol: 'chat', baseUrl: 'https://api.hyperbolic.ai/inference/v1',
    variables: ['HYPERBOLIC_API_KEY'], keyPage: 'https://app.hyperbolic.ai/settings/api-keys', calm: ALWAYS_THINKS, fields: COUNT,
    models: [model('glm-5.3-flash', 0.15, 0.5), model('mimo-v2.6-flash', 0.14, 0.28)],
  },
  {
    id: 'cloudflare', name: 'Cloudflare Workers AI', group: 'hosts', protocol: 'chat', ownAddress: true,
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account id}/ai/v1',
    variables: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY'], keyPage: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai', list: null,
    calm: TEMPLATE, limit: 'max_completion_tokens', fields: COUNT, picture: { detail: 'high' },
    models: [model('@cf/google/gemma-4-26b-a4b-it', 0.1, 0.3), model('@cf/qwen/qwen3.8-27b', 0.45, 3.2)],
  },

  // ───────────────────────────── the same companies in mainland China, with accounts of their own ─────────────────────────────
  {
    ...alibaba, id: 'alibaba-cn', name: '阿里云百炼 (Qwen)', group: 'china', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyPage: 'https://bailian.console.aliyun.com', models: [model('qwen3.8-flash', 0.113, 0.382), model('qwen4-max', 1.413, 4.24)],
  },
  { ...seed, id: 'volcengine', name: '火山方舟 (豆包)', group: 'china', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyPage: 'https://ark.volcengine.com/region:cn-beijing/apiKey', models: [model('doubao-seed-2-1-lite-260915'), model('doubao-seed-2-2-turbo-261215')] },
  { ...kimi, id: 'moonshot-cn', name: '月之暗面 (Kimi)', group: 'china', baseUrl: 'https://api.moonshot.cn/v1',
    keyPage: 'https://platform.kimi.com/console/api-keys', models: [model('kimi-k3.1-pro-highspeed'), model('kimi-k3.1-pro')] },
  { ...glm, id: 'zai-cn', name: '智谱 (GLM)', group: 'china', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyPage: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys', models: [model('glm-5.3-flash'), model('glm-5.3-flashx'), model('glm-5.4')] },
  { ...minimax, id: 'minimax-cn', name: 'MiniMax (中国)', group: 'china', baseUrl: 'https://api.minimax.cn/v1',
    keyPage: 'https://platform.minimax.cn', models: [model('MiniMax-M3.1-Flash'), model('MiniMax-M4')] },
  { ...tencent, id: 'tencent-cn', name: '腾讯 (混元)', group: 'china', baseUrl: 'https://tokenhub.tencentmaas.com/v1',
    keyPage: 'https://console.cloud.tencent.com/tokenhub/apikey', models: [model('hy4-flash'), model('hy4')] },
  { ...step, id: 'stepfun-cn', name: '阶跃星辰 (Step)', group: 'china', baseUrl: 'https://api.stepfun.com/v1',
    keyPage: 'https://platform.stepfun.com/interface-key', models: [model('step-3.7-flash'), model('step-5')] },
  { id: 'baidu', name: '百度千帆 (ERNIE)', group: 'china', protocol: 'chat', baseUrl: 'https://qianfan.baidubce.com/v2',
    variables: [], keyPage: 'https://console.bce.baidu.com/qianfan', calm: THINKING, fields: COUNT,
    models: [model('ernie-5.5-flash-preview'), model('ernie-5.1')] },

  // ───────────────────────────── programs that run a model on this computer ─────────────────────────────
  {
    id: 'ollama', name: 'Ollama', group: 'here', protocol: 'ollama', baseUrl: 'http://localhost:11434', ownAddress: true,
    variables: ['OLLAMA_API_KEY'], keyPage: null, list: '/api/tags', longest: 4096,
    // Loading a model takes far longer than using it, so it stays between two requests.
    // And what does not fit is an error, or the instructions would be cut away without a word.
    fields: { keep_alive: '30m', truncate: false, shift: false }, firm: ['truncate', 'shift'],
    // For a graphics card with 6 GB, the same with more to choose from, for 12 GB, and for 24 GB.
    models: [model('qwen3.5:4b', 0, 0), model('qwen3-vl:4b-instruct', 0, 0), model('qwen3.5:9b', 0, 0), model('qwen3.8:27b', 0, 0)],
  },
  { ...here, id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', variables: ['LM_API_TOKEN'], list: '../api/v1/models', calm: EFFORT },
  // Until October 2026 at 8080.
  { ...here, id: 'llamacpp', name: 'llama.cpp', baseUrl: 'http://localhost:9931/v1', variables: ['LLAMA_API_KEY'], calm: TEMPLATE },
  { ...here, id: 'jan', name: 'Jan', baseUrl: 'http://localhost:1337/v1', calm: TEMPLATE },
  { ...here, id: 'koboldcpp', name: 'KoboldCpp', baseUrl: 'http://localhost:5001/v1', calm: EFFORT },
  { ...here, id: 'localai', name: 'LocalAI', baseUrl: 'http://localhost:8080/v1', variables: ['LOCALAI_API_KEY'], calm: EFFORT },
  { ...here, id: 'textgen', name: 'TextGen (text-generation-webui)', baseUrl: 'http://localhost:5000/v1', calm: SWITCH },
  { ...here, id: 'lemonade', name: 'Lemonade', baseUrl: 'http://localhost:13305/v1', variables: ['LEMONADE_API_KEY'], calm: SWITCH },
  { ...here, id: 'docker', name: 'Docker Model Runner', baseUrl: 'http://localhost:12434/engines/v1', path: '/engines/v1', calm: TEMPLATE },
  { ...here, id: 'vllm', name: 'vLLM', baseUrl: 'http://localhost:8000/v1', variables: ['VLLM_API_KEY'], limit: 'max_completion_tokens', calm: TEMPLATE },
  { ...here, id: 'sglang', name: 'SGLang', baseUrl: 'http://localhost:30000/v1', calm: TEMPLATE },

  // ───────────────────────────── everything else ─────────────────────────────
  {
    id: 'custom', name: 'Another server', group: 'other', protocol: 'chat', baseUrl: '', ownAddress: true, path: '/v1',
    variables: [], keyPage: null, calm: EVERY_WAY, fields: COUNT, models: [],
  },
];

export const serviceOf = (id: string): ServiceInfo => {
  const service = SERVICES.find((one) => one.id === id);
  if (!service) throw new Error(`There is no service "${id}"`);
  return service;
};
