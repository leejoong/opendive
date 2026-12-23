/**
 * What the name of a model tells about it, taken from the papers, cards and
 * chat templates of its makers in December 2026.
 *
 * The table need not be complete, or right for ever: a model without a row is
 * tried out, and so is one with a row (tryout.ts). It only saves questions that
 * would go wrong the first time.
 */

import type { Measure } from '../core/types.ts';
import type { Fields } from './quirks.ts';

export interface Family {
  /** Missing where its makers do not say. */
  sees?: boolean;
  measure?: Measure;
  /** Thinking cannot be switched off. A little of it is the least one can ask for. */
  alwaysThinks?: boolean;
  /**
   * What `reasoning_effort` has to say to its template for the least thinking. Missing where the usual switches are
   * enough, and null where any such word would even be an error.
   */
  effort?: string | null;
  /** What switches thinking off in its template, besides the usual two names. */
  off?: Fields;
  /** Its template drops instructions without a word, so they have to stand in front of the request. */
  noSystem?: boolean;
}

type Looks = readonly [name: RegExp, sees?: boolean, measure?: Measure];

/** The first one that fits counts. */
const LOOKS: readonly Looks[] = [
  // Made for screens. They come first, because many carry the name of the model they were made from.
  [/gui-?owl-?1\.5|ui-?venus|lbs-27b|mai-ui|qwen-?cua|gui-plus|gelato|gelab|sico-gui|fara-?1\.5|holo-?[34]|holotron|mage-vl-cowork|molmoweb|toolcua/, true, 'thousand'],
  [/ui-?tars-?1\.5|gta1|opencua|scalecua|fara-?7b|gui-?owl|groundnext|holo-?1/, true, 'pixels'],
  [/ui-?tars/, true, 'thousand'],
  // These only read, although their relatives see.
  [/gpt-?oss|seed-?oss|deepseek-?r1|qwen3\.8-2\.4t|glm-5\.3(?!-flash)|step-3\.5|mimo-v2-|gemma-?3.*(270m|(?<!\d)1b)|kimi-k2(?!\.[567])/, false],
  [/(^|[/.])(claude|gpt-[4-9])/, true, 'pixels'],
  [/(^|\/)gemini-|gemma-?4|muse-spark/, true, 'thousand'],
  [/gemma-?3/, true],
  [/gemma-?2/, false],
  [/(^|[/.])nova-/, undefined, 'thousand'],
  [/hyperclova.*(vision|think-32b)|exaone-4\.5|kanana-(1\.5-v|2-o)/, true],
  [/hyperclova|exaone|kanana|hcx-(dash-002|007)/, false],
  [/(doubao|dola)-?seed|(^|\/)seed-[12]/, undefined, 'thousand'],
  [/qwen-?2\.5-?vl/, true, 'pixels'],
  [/qwen-?2-?vl|qvq/, true, 'thousand'],
  [/qwen-?3-?vl|qwen-?3\.[5-9]|qwen-?4/, true, 'thousand'],
  [/qwen.*omni/, true],
  [/qwen-?[23]|qwq/, false],
  [/deepseek-flash|deepseek-?v4\.1/, true, 'pixels'],
  [/deepseek(?!.*(vl|vision|ocr))/, false],
  [/kimi-k3(?!\.2)/, true, 'pixels'],
  [/kimi-(k|vl)/, true],
  [/glm-(4\.[56]v|5v|5\.3-flash|5\.4)/, true, 'thousand'],
  [/autoglm/, true, 'thousand'],
  [/glm-(?!ocr)/, false],
  [/minimax-m3\.1/, true, 'pixels'],
  [/minimax-m3/, true, 'thousand'],
  [/minimax-m2/, false],
  [/mistral-large-4/, true, 'thousand'],
  [/ministral-3|mistral-(small|medium)-?[34]|mistral-large-3|pixtral|magistral-small|devstral-small-2|nemochonk/, true],
  [/mistral-(7b|nemo)|mixtral|codestral|devstral-2-/, false],
  [/internvl|minicpm-?v|lfm-?[\d.]+-vl|north-micro-vision|molmo-?2/, true, 'thousand'],
  [/phi-?4-(multimodal|reasoning-vision)|nemotron.*(vl|omni)|llama-?3\.2.*vision|llama-?4|muse-glimmer|inkling|molmo|granite.*vision|llava/, true],
  [/mimo-v2\.[5-9]|(^|\/)hy-?4|step-?(3|5)|ernie.*vl|command-a-(vision|plus)|aya-vision|ling-3\.2|longcat-2\.5|intern-s2|sage-s2/, true],
  [/minicpm-?\d|lfm(?!.*omni)|(^|\/)phi-?\d|nemotron|llama|olmo|smollm|solar|a\.x-k|granite|command-[ar]|north-mini|(^|\/)(ling-|hy-?3)|ernie-5\.(1|5-flash)/, false],
];

/** A name that says so itself knows better than the table. */
const SAYS_SO = /(?<![a-z])(vl|vision|visual|multimodal)(?![a-z])|paligemma|glm-\d(\.\d)?v(?![a-z])/;

type Thinks = readonly [name: RegExp, how: Pick<Family, 'alwaysThinks' | 'effort' | 'off' | 'noSystem'>];

const THINKS: readonly Thinks[] = [
  [/gpt-?oss|gpt-6\.3|grok-4\.7|claude-(sonnet|opus)-5[.-]6|claude-fable|gemini-4-carbon/, { alwaysThinks: true }],
  [/glm-5\.[34]|kimi-k(2\.7|3)|minimax-m(3\.1|4)|(^|\/)step-?\d|mistral-large-4|nemochonk|sage-s2/, { alwaysThinks: true }],
  [/muse-(spark|glimmer-1\.5)|deepseek-?r1|(qwen|olmo).*think|qwq|qvq/, { alwaysThinks: true }],
  [/muse-glimmer/, { alwaysThinks: true, off: { reasoning_strength: 'low' } }],
  [/qwen-?3\.8|qwen-?4|holo-?4-27b/, { effort: null }],
  [/inkling/, { effort: 'none' }],
  [/(^|\/)hy-?4/, { effort: 'no_think' }],
  // Here this word switches it off.
  [/solar-?open/, { effort: 'low' }],
  [/minimax-m3/, { off: { thinking_mode: 'disabled' } }],
  [/seed-?oss/, { off: { thinking_budget: 0 } }],
  [/hyperclova.*think/, { off: { skip_reasoning: true } }],
  [/command-a-plus|north-mini/, { off: { reasoning: false } }],
  [/ernie.*vl.*think/, { off: { options: { thinking_mode: false } } }],
  [/phi-?4.*reasoning/, { noSystem: true }],
];

export function familyOf(model: string): Family {
  // Fireworks writes glm-5p3 for GLM-5.3.
  const name = model.toLowerCase().replace(/(?<=\d)p(?=\d)/g, '.');
  const [, looks, measure] = LOOKS.find(([pattern]) => pattern.test(name)) ?? [];
  const sees = SAYS_SO.test(name) || looks;
  return {
    ...(sees !== undefined && { sees }), ...(measure && { measure }),
    ...THINKS.find(([pattern]) => pattern.test(name))?.[1],
  };
}
