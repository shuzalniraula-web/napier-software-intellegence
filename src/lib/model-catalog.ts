/**
 * Model catalog snapshot for the Free Model Library.
 *
 * Generated 2026-12-13 from the public
 * models.dev (OpenCode provider, zero-cost tier) and OpenRouter
 * (zero-cost + NVIDIA) catalogs. Prices and availability change —
 * the provider is the source of truth at run time; this list exists
 * for discovery and choice in the dashboard/workspace UI.
 */

export type CatalogModel = {
  id: string;
  name: string;
  context: number | null;
};

/** OpenCode $0 models — these run in Napier with NO key (OpenCode Free). */
export const OPENCODE_FREE_MODELS: CatalogModel[] = [
  {
    id: "opencode/beam-free",
    name: "Beam Free",
    context: 1048576,
  },
  {
    id: "opencode/big-pickle",
    name: "Big Pickle",
    context: 200000,
  },
  {
    id: "opencode/cat-jam-free",
    name: "Cat Jam Free",
    context: 1048576,
  },
  {
    id: "opencode/crouton-alpha-free",
    name: "Crouton Alpha Free",
    context: 1048576,
  },
  {
    id: "opencode/deepseek-v4-flash-free",
    name: "DeepSeek V4 Flash Free",
    context: 200000,
  },
  {
    id: "opencode/deepseek-v4.1-flash-free",
    name: "DeepSeek V4.1 Flash Free",
    context: 200000,
  },
  {
    id: "opencode/exo-free",
    name: "Exo Free",
    context: 1048576,
  },
  {
    id: "opencode/fledge-alpha-free",
    name: "Fledge Alpha Free",
    context: 1048576,
  },
  {
    id: "opencode/flint-40b-free",
    name: "Flint 40B Free",
    context: 262144,
  },
  {
    id: "opencode/flint-v1.1-free",
    name: "Flint 1.1 Free",
    context: 262144,
  },
  {
    id: "opencode/glm-4.7-free",
    name: "GLM-4.7 Free",
    context: 202752,
  },
  {
    id: "opencode/glm-5-free",
    name: "GLM-5 Free",
    context: 202752,
  },
  {
    id: "opencode/glm-5.3-flash-free",
    name: "GLM-5.3-Flash Free",
    context: 200000,
  },
  {
    id: "opencode/grok-code",
    name: "Grok Code Fast 1",
    context: 256000,
  },
  {
    id: "opencode/hy3-free",
    name: "Hy3 Free",
    context: 190000,
  },
  {
    id: "opencode/hy3-preview-free",
    name: "Hy3 preview Free",
    context: 256000,
  },
  {
    id: "opencode/hy4-flash-free",
    name: "Hy4 flash Free",
    context: 1048576,
  },
  {
    id: "opencode/iceman-free",
    name: "Iceman Free",
    context: 262144,
  },
  {
    id: "opencode/inkling-2-small-free",
    name: "Inkling 2 Small Free",
    context: 1048576,
  },
  {
    id: "opencode/kimi-k2.5-free",
    name: "Kimi K2.5 Free",
    context: 262144,
  },
  {
    id: "opencode/laguna-s-2.1-free",
    name: "Laguna S 2.1 Free",
    context: 256000,
  },
  {
    id: "opencode/ling-2.6-flash-free",
    name: "Ling 2.6 Flash Free",
    context: 262100,
  },
  {
    id: "opencode/ling-3.0-flash-fin-free",
    name: "Ling 3.0 Flash Fin Free",
    context: 262144,
  },
  {
    id: "opencode/ling-3.0-flash-free",
    name: "Ling-3.0-flash Free",
    context: 262144,
  },
  {
    id: "opencode/ling-3.0-tiny-free",
    name: "Ling-3.0-tiny Free",
    context: 262144,
  },
  {
    id: "opencode/ling-3.1-flash-free",
    name: "Ling 3.1 Flash Free",
    context: 262144,
  },
  {
    id: "opencode/ll-alpha-free",
    name: "LL Alpha Free",
    context: 262144,
  },
  {
    id: "opencode/longcat-2.0-free",
    name: "LongCat-2.0 Free",
    context: 1000000,
  },
  {
    id: "opencode/longcat-2.5-free",
    name: "LongCat 2.5 Free",
    context: 1000000,
  },
  {
    id: "opencode/longcat-2.5-preview-free",
    name: "LongCat 2.5 Preview Free",
    context: 1000000,
  },
  {
    id: "opencode/mimo-v2-flash-free",
    name: "MiMo V2 Flash Free",
    context: 262144,
  },
  {
    id: "opencode/mimo-v2-omni-free",
    name: "MiMo V2 Omni Free",
    context: 262144,
  },
  {
    id: "opencode/mimo-v2-pro-free",
    name: "MiMo V2 Pro Free",
    context: 1048576,
  },
  {
    id: "opencode/mimo-v2.5-free",
    name: "MiMo V2.5 Free",
    context: 200000,
  },
  {
    id: "opencode/mimo-v2.6-flash-free",
    name: "MiMo-V2.6-Flash Free",
    context: 200000,
  },
  {
    id: "opencode/minimax-m2.1-free",
    name: "MiniMax-M2.1 Free",
    context: 204800,
  },
  {
    id: "opencode/minimax-m2.5-free",
    name: "MiniMax-M2.5 Free",
    context: 204800,
  },
  {
    id: "opencode/minimax-m3-free",
    name: "MiniMax-M3 Free",
    context: 200000,
  },
  {
    id: "opencode/minimax-m3.1-flash-free",
    name: "MiniMax M3.1 Flash Free",
    context: 1000000,
  },
  {
    id: "opencode/muse-ember-1.1-free",
    name: "Muse Ember 1.1 Free",
    context: 1048576,
  },
  {
    id: "opencode/muse-spark-1.2-contributor-free",
    name: "Muse Spark 1.2 Free",
    context: 1048576,
  },
  {
    id: "opencode/muse-spark-1.3-contributor-free",
    name: "Muse Spark 1.3 Free",
    context: 1048576,
  },
  {
    id: "opencode/nemotron-3-super-free",
    name: "Nemotron 3 Super Free",
    context: 204800,
  },
  {
    id: "opencode/nemotron-3-ultra-free",
    name: "Nemotron 3 Ultra Free",
    context: 1000000,
  },
  {
    id: "opencode/nemotron-3.5-lightning-free",
    name: "Nemotron 3.5 Lightning Free",
    context: 262144,
  },
  {
    id: "opencode/nemotron-3.5-super-vl-free",
    name: "Nemotron 3.5 Super VL Free",
    context: 1048576,
  },
  {
    id: "opencode/north-mini-code-free",
    name: "North Mini Code Free",
    context: 256000,
  },
  {
    id: "opencode/pulse-alpha-free",
    name: "Pulse Alpha Free",
    context: 1048576,
  },
  {
    id: "opencode/qwen3.6-plus-free",
    name: "Qwen3.6 Plus Free",
    context: 262144,
  },
  {
    id: "opencode/qwen4-max-free",
    name: "Qwen4 Max Free",
    context: 1000000,
  },
  {
    id: "opencode/ring-2.6-1t-free",
    name: "Ring 2.6 1T Free",
    context: 262000,
  },
  {
    id: "opencode/seaglass-alpha-free",
    name: "Seaglass Alpha Free",
    context: 1048576,
  },
  {
    id: "opencode/space-bunny-free",
    name: "Space Bunny Free",
    context: 1048576,
  },
  {
    id: "opencode/step-5-preview-free",
    name: "Step 5 Preview Free",
    context: 1000000,
  },
  {
    id: "opencode/subq-savant-1.4-free",
    name: "SubQ Savant 1.4 Free",
    context: 4194304,
  },
  {
    id: "opencode/tidepool-alpha-free",
    name: "Tidepool Alpha Free",
    context: 1048576,
  },
  {
    id: "opencode/tinsel-alpha-free",
    name: "Tinsel Alpha Free",
    context: 1048576,
  },
  {
    id: "opencode/trinity-large-preview-free",
    name: "Trinity Large Preview",
    context: 131072,
  },
  {
    id: "opencode/x-preview-f-free",
    name: "Ox Alpha Free (Unlimited)",
    context: 1000000,
  },
];

/** OpenRouter zero-cost models — usable with a free OpenRouter key. */
export const OPENROUTER_FREE_MODELS: CatalogModel[] = [
  {
    id: "~recursive/flint-latest:free",
    name: "Recursive: Flint Latest (free)",
    context: 262144,
  },
  {
    id: "google/gemma-4-26b-a4b-it:free",
    name: "Google: Gemma 4 26B A4B  (free)",
    context: 262144,
  },
  {
    id: "google/gemma-4-31b-it:free",
    name: "Google: Gemma 4 31B (free)",
    context: 262144,
  },
  {
    id: "liquid/lfm-3-1.7b:free",
    name: "LiquidAI: LFM3-1.7B (free)",
    context: 262144,
  },
  {
    id: "meta/muse-ember-1.1:free",
    name: "Meta: Muse Ember 1.1 (free)",
    context: 1048576,
  },
  {
    id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    name: "NVIDIA: Nemotron 3 Nano Omni (free)",
    context: 256000,
  },
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    name: "NVIDIA: Nemotron 3 Ultra (free)",
    context: 1000000,
  },
  {
    id: "nvidia/nemotron-3.5-lightning:free",
    name: "NVIDIA: Nemotron 3.5 Lightning (free)",
    context: 1000000,
  },
  {
    id: "nvidia/nemotron-3.5-super-vl:free",
    name: "NVIDIA: Nemotron 3.5 Super VL (free)",
    context: 1000000,
  },
  {
    id: "openrouter/free",
    name: "Free Models Router",
    context: 200000,
  },
  {
    id: "recursive/flint-v1.1:free",
    name: "Recursive: Flint 1.1 (free)",
    context: 262144,
  },
  {
    id: "scaledown/toolcall:free",
    name: "ScaleDown: Toolcall (free)",
    context: 1000000,
  },
];

/** NVIDIA models on OpenRouter (free variants marked; NIM keys come from build.nvidia.com). */
export const NVIDIA_MODELS: Array<CatalogModel & { free: boolean }> = [
  {
    id: "nvidia/nemotron-3-nano-30b-a3b",
    name: "NVIDIA: Nemotron 3 Nano 30B A3B",
    context: 262144,
    free: false,
  },
  {
    id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    name: "NVIDIA: Nemotron 3 Nano Omni (free)",
    context: 256000,
    free: true,
  },
  {
    id: "nvidia/nemotron-3-super-120b-a12b",
    name: "NVIDIA: Nemotron 3 Super",
    context: 262144,
    free: false,
  },
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b",
    name: "NVIDIA: Nemotron 3 Ultra",
    context: 262144,
    free: false,
  },
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    name: "NVIDIA: Nemotron 3 Ultra (free)",
    context: 1000000,
    free: true,
  },
  {
    id: "nvidia/nemotron-3.5-lightning",
    name: "NVIDIA: Nemotron 3.5 Lightning",
    context: 1048576,
    free: false,
  },
  {
    id: "nvidia/nemotron-3.5-lightning:free",
    name: "NVIDIA: Nemotron 3.5 Lightning (free)",
    context: 1000000,
    free: true,
  },
  {
    id: "nvidia/nemotron-3.5-super-vl",
    name: "NVIDIA: Nemotron 3.5 Super VL",
    context: 1048576,
    free: false,
  },
  {
    id: "nvidia/nemotron-3.5-super-vl:free",
    name: "NVIDIA: Nemotron 3.5 Super VL (free)",
    context: 1000000,
    free: true,
  },
  {
    id: "nvidia/switchyard",
    name: "NVIDIA: Switchyard",
    context: 1000000,
    free: false,
  },
];

/** Curated shortlist shown first in pickers (full ids, opencode/ prefix). */
export const OPENCODE_FREE_SHORTLIST: string[] = [
  "opencode/big-pickle",
  "opencode/muse-ember-1.1-free",
  "opencode/hy4-flash-free",
  "opencode/iceman-free",
  "opencode/deepseek-v4-flash-free",
  "opencode/glm-5-free",
  "opencode/kimi-k2.5-free",
  "opencode/qwen4-max-free",
  "opencode/mimo-v2.6-flash-free",
  "opencode/minimax-m2.5-free",
  "opencode/nemotron-3.5-lightning-free",
  "opencode/exo-free",
];
