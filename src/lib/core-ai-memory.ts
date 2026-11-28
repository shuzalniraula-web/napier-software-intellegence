import { useCallback, useEffect, useState } from "react";
import type { CoreAiPillar, CoreAiSource } from "@/lib/core-ai";
import { isSafeCoworkSourcePath } from "@/lib/cowork";

export type CoreAiMemoryItem = {
  id: string;
  question: string;
  answer: string;
  createdAt: number;
  repository: string;
  nodeId: string;
  nodeLabel: string;
  filePath?: string;
  pillar: CoreAiPillar;
  sources: CoreAiSource[];
  pinned: boolean;
  provider?: string;
  platformFallback?: boolean;
  evidenceRef?: string;
};

const STORAGE_KEY = "nykst.core-ai.memory.v1";
const MAX_ITEMS = 80;
const PILLARS = new Set<CoreAiPillar>(["code", "architecture", "impact", "history", "memory"]);

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanUrl(value: unknown) {
  const url = cleanText(value, 2_000);
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function cleanSource(value: unknown): CoreAiSource | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const kind = source["kind"];
  if (kind !== "file" && kind !== "commit" && kind !== "pull_request") return null;
  const id = cleanText(source["id"], 12);
  const label = cleanText(source["label"], 500);
  if (!id || !label) return null;
  const path = cleanText(source["path"], 500);
  const sha = cleanText(source["sha"], 100);
  const pullRequest =
    typeof source["pullRequest"] === "number" && Number.isFinite(source["pullRequest"])
      ? source["pullRequest"]
      : undefined;
  const line =
    typeof source["line"] === "number" && Number.isFinite(source["line"])
      ? source["line"]
      : undefined;
  const lineCount =
    typeof source["lineCount"] === "number" && Number.isFinite(source["lineCount"])
      ? source["lineCount"]
      : undefined;
  const url = cleanUrl(source["url"]);
  if (path && !isSafeCoworkSourcePath(path)) return null;
  return {
    id,
    kind,
    label,
    strength: source["strength"] === "exact" ? "exact" : "verified",
    ...(path ? { path } : {}),
    ...(line ? { line } : {}),
    ...(lineCount ? { lineCount } : {}),
    ...(sha ? { sha } : {}),
    ...(pullRequest ? { pullRequest } : {}),
    ...(url ? { url } : {}),
  };
}

export function normalizeCoreAiMemory(value: unknown): CoreAiMemoryItem[] {
  if (!Array.isArray(value)) return [];
  const items: CoreAiMemoryItem[] = [];
  const ids = new Set<string>();
  for (const raw of value.slice(0, MAX_ITEMS)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const id = cleanText(item["id"], 120);
    const question = cleanText(item["question"], 1_000);
    const answer = cleanText(item["answer"], 20_000);
    const repository = cleanText(item["repository"], 300);
    const nodeId = cleanText(item["nodeId"], 4_096);
    const nodeLabel = cleanText(item["nodeLabel"], 500);
    const pillar = item["pillar"];
    if (
      !id ||
      ids.has(id) ||
      !question ||
      !answer ||
      !repository ||
      !nodeId ||
      !nodeLabel ||
      typeof pillar !== "string" ||
      !PILLARS.has(pillar as CoreAiPillar)
    ) {
      continue;
    }
    ids.add(id);
    const createdAt =
      typeof item["createdAt"] === "number" && Number.isFinite(item["createdAt"])
        ? item["createdAt"]
        : 0;
    const filePath = cleanText(item["filePath"], 500);
    if (filePath && !isSafeCoworkSourcePath(filePath)) continue;
    const seenSourceIds = new Set<string>();
    const sources = Array.isArray(item["sources"])
      ? item["sources"]
          .slice(0, 24)
          .map(cleanSource)
          .filter((source): source is CoreAiSource => {
            if (!source) return false;
            const key = source.id.toUpperCase();
            if (seenSourceIds.has(key)) return false;
            seenSourceIds.add(key);
            return true;
          })
      : [];
    const provider = cleanText(item["provider"], 100);
    const evidenceRef = cleanText(item["evidenceRef"], 200);
    items.push({
      id,
      question,
      answer,
      createdAt,
      repository,
      nodeId,
      nodeLabel,
      ...(filePath ? { filePath } : {}),
      pillar: pillar as CoreAiPillar,
      sources,
      pinned: item["pinned"] === true,
      ...(provider ? { provider } : {}),
      platformFallback: item["platformFallback"] === true,
      ...(evidenceRef ? { evidenceRef } : {}),
    });
  }
  return items.sort((left, right) => right.createdAt - left.createdAt).slice(0, MAX_ITEMS);
}

function storageKey(repository: string) {
  return `${STORAGE_KEY}:${repository || "anonymous"}`;
}

function readMemory(repository: string) {
  if (typeof window === "undefined") return [];
  try {
    return normalizeCoreAiMemory(JSON.parse(localStorage.getItem(storageKey(repository)) ?? "[]"));
  } catch {
    return [];
  }
}

function writeMemory(items: CoreAiMemoryItem[], repository: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(storageKey(repository), JSON.stringify(items.slice(0, MAX_ITEMS)));
  } catch {
    // The current answer remains usable when browser storage is unavailable.
  }
}

function newMemoryId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return `memory_${crypto.randomUUID()}`;
  return `memory_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Persistent AI findings kept in this browser, partitioned by repository. */
export function useCoreAiMemory(repository: string) {
  const [items, setItems] = useState<CoreAiMemoryItem[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setItems(readMemory(repository));
    setReady(true);
    const handler = (event: StorageEvent) => {
      if (event.key === storageKey(repository)) setItems(readMemory(repository));
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, [repository]);

  const add = useCallback(
    (item: Omit<CoreAiMemoryItem, "id" | "createdAt" | "pinned">) => {
      const entry: CoreAiMemoryItem = {
        ...item,
        id: newMemoryId(),
        createdAt: Date.now(),
        pinned: false,
      };
      setItems((current) => {
        const next = normalizeCoreAiMemory([entry, ...current]);
        writeMemory(next, repository);
        return next;
      });
      return entry.id;
    },
    [repository],
  );

  const remove = useCallback(
    (id: string) => {
      setItems((current) => {
        const next = current.filter((item) => item.id !== id);
        writeMemory(next, repository);
        return next;
      });
    },
    [repository],
  );

  const togglePinned = useCallback(
    (id: string) => {
      setItems((current) => {
        const next = current.map((item) =>
          item.id === id ? { ...item, pinned: !item.pinned } : item,
        );
        writeMemory(next, repository);
        return next;
      });
    },
    [repository],
  );

  const clear = useCallback(() => {
    setItems([]);
    writeMemory([], repository);
  }, [repository]);

  return { items, ready, add, remove, togglePinned, clear };
}

export type CoreAiMemoryController = ReturnType<typeof useCoreAiMemory>;
