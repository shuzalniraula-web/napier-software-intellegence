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

/**
 * OpenCode $0 models — these run in Napier with NO key (OpenCode Free).
 * Union of the installed CLI's live `opencode models opencode` listings
 * (verified 2026-12-25, two listings differed slightly as the provider
 * rotates its free set): the sandbox re-checks the pick against the
 * live CLI at run time and falls back to a live model if it retired.
 */
export const OPENCODE_FREE_MODELS: CatalogModel[] = [
  { id: "opencode/big-pickle", name: "Big Pickle", context: 200000 },
  { id: "opencode/beam-free", name: "Beam Free", context: null },
  { id: "opencode/muse-ember-1.1-free", name: "Muse Ember 1.1 Free", context: null },
  { id: "opencode/hy4-flash-free", name: "HY4 Flash Free", context: null },
  { id: "opencode/iceman-free", name: "Iceman Free", context: null },
  { id: "opencode/deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", context: null },
  { id: "opencode/flint-v1.1-free", name: "Flint 1.1 Free", context: null },
  { id: "opencode/flint-40b-free", name: "Flint 40B Free", context: null },
  { id: "opencode/glm-5.3-flash-free", name: "GLM-5.3 Flash Free", context: null },
  { id: "opencode/inkling-2-small-free", name: "Inkling 2 Small Free", context: null },
  { id: "opencode/longcat-2.5-free", name: "Longcat 2.5 Free", context: null },
  { id: "opencode/mimo-v2.6-flash-free", name: "MiMo V2.6 Flash Free", context: null },
  { id: "opencode/nemotron-3.5-lightning-free", name: "Nemotron 3.5 Lightning Free", context: null },
  { id: "opencode/nemotron-3.5-super-vl-free", name: "Nemotron 3.5 Super VL Free", context: null },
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
  "opencode/beam-free",
  "opencode/muse-ember-1.1-free",
  "opencode/hy4-flash-free",
  "opencode/iceman-free",
  "opencode/deepseek-v4.1-flash-free",
  "opencode/flint-v1.1-free",
  "opencode/flint-40b-free",
  "opencode/glm-5.3-flash-free",
  "opencode/inkling-2-small-free",
  "opencode/longcat-2.5-free",
  "opencode/mimo-v2.6-flash-free",
  "opencode/nemotron-3.5-lightning-free",
  "opencode/nemotron-3.5-super-vl-free",
];

