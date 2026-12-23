import assert from 'node:assert/strict';
import { test } from 'node:test';
import { familyOf } from '../src/brains/families.ts';

/** Names as services, Ollama and Hugging Face write them, and what their makers say about them. */
const LOOKS: Record<string, string> = {
  'sees, in pixels': `gpt-6-luna gpt-6.1-terra openai.gpt-6-luna openai/gpt-6-luna gpt-4o-mini claude-haiku-5-5 anthropic.claude-haiku-5-5
    anthropic/claude-opus-5.6 global.anthropic.claude-sonnet-5-6 qwen2.5vl:7b Qwen/Qwen2.5-VL-7B-Instruct kimi-k3 kimi-k3.1-pro
    deepseek-flash deepseek-v4.1-flash accounts/fireworks/models/deepseek-v4p1-flash-1017 MiniMax-M3.1-Flash ByteDance-Seed/UI-TARS-1.5-7B
    mPLUG/GUI-Owl-7B Hcompany/Holo1.5-7B microsoft/Fara-7B Salesforce/GTA1-7B-2507 xlangai/OpenCUA-32B`,
  'sees, in thousandths': `gemini-3.5-flash-lite google/gemini-helium gemma4:12b google/gemma-4-31B-it @cf/google/gemma-4-26b-a4b-it muse-spark-1.1
    qwen3-vl:4b-instruct Qwen/Qwen3-VL-8B-Thinking Qwen/Qwen2-VL-7B-Instruct qwen2-vl-7b Qwen/QVQ-72B-Preview qwen3.5:4b qwen3.5-plus qwen3.8-max qwen-3.8-27b Qwen/Qwen3.8-27B qwen4 Qwen/Qwen4-35B-A3B xlangai/Qwen-CUA
    glm-5.3-flash accounts/fireworks/models/glm-5p3-flash zai-org/GLM-5.3-Flash-BF16 glm-5.4 zai-org/GLM-4.6V-Flash glm-5v-turbo MiniMax-M3 mistral-large-4
    mistralai/Mistral-Large-4-1T-A52B ui-tars-2b-sft mPLUG/GUI-Owl-1.5-8B-Instruct Hcompany/Holo-3.1-9B holo4-35b-a3b Hcompany/Holotron4-30B-A3B
    microsoft/Fara1.5-9B inclusionAI/UI-Venus-2-9B Tongyi-MAI/MAI-UI-8B microsoft/Sico-GUI-4B mlfoundations/Gelato-30B-A3B stepfun-ai/GELab-Zero-4B-preview
    microsoft/Mage-VL-Cowork molmoweb2 gui-plus OpenGVLab/InternVL3_5-8B openbmb/MiniCPM-V-4.7-1B minicpm-v LiquidAI/LFM3-VL-2B LiquidAI/LFM-2.5-VL-1.6B allenai/Molmo2-8B
    CohereLabs/North-Micro-Vision-Instruct`,
  sees: `gemma3:4b gemma3:12b google/gemma-3n-E4B-it muse-glimmer-1.5 inkling-2-mini qwen3-omni-flash kimi-k3.2-flash kimi-k2.6 moonshotai/Kimi-K2.7-Code
    mistralai/Mistral-Small-4-119B-2603 ministral-3:8b mistral-small3.2 mistralai/Mistral-Medium-3.5-128B mistralai/Magistral-Small-2509
    mistralai/Devstral-Small-2-24B-Instruct-2512 mistralai/NemoChonk-Nano-95B-A7B-Preview allenai/Molmo3-8B command-a-vision-07-2025 command-a-plus-05-2026
    microsoft/Phi-4-reasoning-vision-15B microsoft/Phi-4-multimodal-instruct nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16 llama3.2-vision:11b
    meta-llama/Llama-3.2-11B-Vision-Instruct llama4:scout llava:7b LGAI-EXAONE/EXAONE-4.5-33B naver-hyperclovax/HyperCLOVAX-SEED-Think-32B
    kakaocorp/kanana-1.5-v-3b-instruct kakaocorp/kanana-2-o-1.3b step-3.7-flash stepfun-ai/Step3-VL-10B mimo-v2.6 tencent/Hy4-flash
    ibm-granite/granite-vision-5.0-4b inclusionAI/Ling-3.2-flash baidu/ERNIE-4.5-VL-28B-A3B-Thinking
    inclusionai/ling-3.0-flash-vl zai-org/glm-4v-9b zai-org/GLM-4.1V-9B-Thinking microsoft/Phi-3.5-vision-instruct google/paligemma-2-3b-mix-448`,
  reads: `openai/gpt-oss-120b gpt-oss:20b gemma3:1b google/gemma-3-270m-it gemma2:9b unsloth/gemma-3-1b-it-GGUF Qwen/Qwen3.8-2.4T-A95B qwen3:8b qwen3-max
    qwen3-coder-next Qwen/QwQ-32B qwen2.5:7b glm-5.3 zai-org/GLM-5.3-BF16 glm-5.2 glm-4.7-flash moonshotai/Kimi-K2-Thinking kimi-k2-0905-preview deepseek-v4-pro
    deepseek-ai/DeepSeek-V4-Flash-0731 deepseek-r1:8b deepseek-ai/DeepSeek-R1-Distill-Qwen-7B deepseek-ai/DeepSeek-V3.2 MiniMax-M2.7
    mistralai/Devstral-2-123B-Instruct-2512 mistralai/Mistral-Nemo-Instruct-2407 ByteDance-Seed/Seed-OSS-36B-Instruct openbmb/MiniCPM5-2B LiquidAI/LFM3-1.7B
    command-a-03-2025 CohereLabs/North-Mini-Code-1.0 phi4 phi4-mini nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16 llama3.2:3b llama3.3:70b
    LGAI-EXAONE/EXAONE-4.0-32B LGAI-EXAONE/K-EXAONE-2.0-750B-A37B naver-hyperclovax/HyperCLOVAX-SEED-Think-14B HCX-DASH-002 kakaocorp/kanana-2-3b-instruct
    step-3.5-flash XiaomiMiMo/MiMo-V2-Flash solar-open2 solar-pro-4 granite4.1:8b allenai/Olmo-3-7B-Think inclusionAI/Ling-3.0-flash ernie-5.1`,
  'in thousandths': 'amazon.nova-2-lite-v1:0 us.amazon.nova-2-lite-v1:0 doubao-seed-2-1-lite-260915 seed-2-0-mini-260428 dola-seed-2-1-turbo-260628',
  '': 'chatgpt-x grok-4.3 dolphin3:8b arcee-ai/SuperNova-Medius MiniMax-M4 mistral-small-2603 HCX-005 LiquidAI/LFM3-Omni-2B glm-ocr deepseek-ocr some-model',
};

test('the name of a model tells whether it sees and how it counts', () => {
  for (const [told, names] of Object.entries(LOOKS)) {
    for (const name of names.trim().split(/\s+/)) {
      const { sees, measure } = familyOf(name);
      const known = [sees === undefined ? '' : sees ? 'sees' : 'reads', measure ? `in ${measure === 'pixels' ? 'pixels' : 'thousandths'}` : ''];
      assert.equal(known.filter(Boolean).join(', '), told, name);
    }
  }
});

test('and whether it can stop thinking', () => {
  for (const name of [
    'gpt-oss:20b', 'gpt-6.3-astra', 'grok-4.7', 'claude-sonnet-5-6', 'anthropic/claude-opus-5.6', 'gemini-4-carbon', 'accounts/fireworks/models/glm-5p3-flash',
    'glm-5.4', 'kimi-k3.1-pro', 'MiniMax-M3.1-Flash', 'MiniMax-M4', 'step-3.7-flash', 'mistral-large-4-0', 'muse-glimmer-1.5:30b', 'deepseek-r1:8b', 'Qwen/Qwen3-VL-8B-Thinking',
  ]) assert.equal(familyOf(name).alwaysThinks, true, name);
  for (const name of [
    'gpt-6-luna', 'grok-4.3', 'claude-haiku-5-5', 'gemini-3.5-flash-lite', 'glm-5.2', 'kimi-k2.6', 'MiniMax-M3', 'qwen3.5:4b', 'qwen4:35b-a3b', 'gemma4:12b', 'mistral-small-2603',
  ]) assert.equal(familyOf(name).alwaysThinks, undefined, name);
});

test('and what its template understands by not thinking', () => {
  assert.equal(familyOf('Qwen/Qwen4-35B-A3B').effort, null);
  assert.equal(familyOf('Qwen/Qwen3.8-27B').effort, null);
  assert.equal(familyOf('tencent/Hy4-flash').effort, 'no_think');
  assert.equal(familyOf('thinkingmachines/Inkling-2-Mini').effort, 'none');
  assert.deepEqual(familyOf('MiniMaxAI/MiniMax-M3').off, { thinking_mode: 'disabled' });
  assert.deepEqual(familyOf('CohereLabs/North-Mini-Code-1.0').off, { reasoning: false });
  assert.deepEqual(familyOf('baidu/ERNIE-4.5-VL-28B-A3B-Thinking').off, { options: { thinking_mode: false } });
  assert.deepEqual(familyOf('meta/muse-glimmer-1.0:30b').off, { reasoning_strength: 'low' });
  assert.equal(familyOf('microsoft/Phi-4-reasoning-vision-15B').noSystem, true);
});
