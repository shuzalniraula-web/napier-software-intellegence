import type TS from "typescript";
import { isJsTsPath } from "./languages";
import { parseGeneric } from "./parse-generic";
import {
  setParser,
  parseJsonc as coreParseJsonc,
  parseSource as coreParseSource,
  type ParsedSource,
} from "./parse-core";

export type { ParsedSource } from "./parse-core";

let ready = false;
let loadedModule: typeof TS | null = null;

/**
 * The Worker loads the compiler through its bundled Node-compatible module.
 * The browser loads the same compiler as a plain UMD script served from
 * /vendor/typescript.js — no Node host, no bundling of `require("fs")`.
 */
async function loadServerParser(): Promise<typeof TS> {
  const scope = globalThis as { __filename?: string; __dirname?: string };
  scope.__filename ??= "/node_modules/typescript/lib/typescript.js";
  scope.__dirname ??= "/node_modules/typescript/lib";
  const mod = (await import("typescript")) as typeof TS & { default?: typeof TS };
  return mod.default ?? mod;
}

async function loadBrowserParser(): Promise<typeof TS> {
  const globalScope = globalThis as { ts?: typeof TS };
  if (globalScope.ts) return globalScope.ts;
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-nykst-ts]");
    if (existing) {
      if (globalScope.ts) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("The TypeScript parser could not be loaded.")),
        { once: true },
      );
      return;
    }
    const script = document.createElement("script");
    script.src = "/vendor/typescript.js";
    script.dataset["nykstTs"] = "true";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("The TypeScript parser could not be loaded."));
    document.head.appendChild(script);
  });
  if (!globalScope.ts) throw new Error("The TypeScript parser did not register in the browser.");
  return globalScope.ts;
}

export async function loadParser() {
  if (ready) return;
  const api = typeof window === "undefined" ? await loadServerParser() : await loadBrowserParser();
  setParser(api);
  loadedModule = api;
  ready = true;
}

/**
 * The loaded compiler module, or null before loadParser() has run.
 *
 * Callers that need the compiler itself (to build a SourceFile and read
 * syntax diagnostics) must go through loadParser() first. Importing the module
 * independently produces a different object on the edge — one whose methods
 * exist but whose internals are undefined — so sharing this instance is the
 * only way to get a working compiler.
 */
export function loadedTsModule(): typeof TS | null {
  return loadedModule;
}

/**
 * One entry point for every language. JavaScript and TypeScript get the real
 * compiler AST; every other language is read with the pattern extractor and
 * needs no compiler at all, so a Python or Go repository never downloads one.
 */
export function parseSource(path: string, content: string): ParsedSource {
  if (!isJsTsPath(path)) return parseGeneric(path, content);
  if (!ready) throw new Error("The parser must be loaded before parsing source.");
  return coreParseSource(path, content);
}

export function parseJsonc(text: string): Record<string, unknown> | null {
  if (!ready) throw new Error("The parser must be loaded before parsing JSON.");
  return coreParseJsonc(text);
}
