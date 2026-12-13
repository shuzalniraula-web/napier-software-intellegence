import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { currentUserId, decryptKey, encryptKey } from "@/lib/byok.server";

/**
 * Per-user Buildspace coding-agent connections.
 *
 * A signed-in (GitHub) user connects their OWN agent credential so
 * Buildspace runs spend their plan, not an operator key:
 *
 *   claude  subscription → CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`
 *                         (Pro/Max/Ultra/Team/Enterprise subscription)
 *   claude  api_key      → ANTHROPIC_API_KEY from the Claude Console
 *   codex   subscription → a ChatGPT/Codex access token, or the contents of
 *                         ~/.codex/auth.json from a machine where the user ran
 *                         `codex login` (their ChatGPT plan sign-in)
 *   codex   api_key      → an OpenAI API key
 *   cursor  api_key      → CURSOR_API_KEY from cursor.com/dashboard/api.
 *                         Cursor's documented automation credential; CLI runs
 *                         draw on the user's Cursor plan. Cursor has no
 *                         subscription-token env for headless runs, so we do
 *                         not pretend otherwise.
 *   opencode api_key     → a provider API key (the user's choice of provider
 *                         — anthropic, openai, google, deepseek, openrouter,
 *                         groq, xai, mistral, moonshotai, alibaba, zai, or
 *                         opencode — is recorded inside the encrypted
 *                         credential JSON; env names per models.dev).
 *                         Provider keys are OpenCode's documented CI
 *                         credential. Subscription tokens are NOT accepted:
 *                         Anthropic disallows Claude subscription use via
 *                         third-party tools.
 *   gemini   api_key     → a Google AI Studio API key (GEMINI_API_KEY).
 *                         Google-account OAuth login is interactive, so it
 *                         is not offered as a paste-in credential.
 *   qwen     api_key     → an Alibaba DashScope API key (read by Qwen Code
 *                         via --auth-type openai + OPENAI_API_KEY).
 *
 * Stored AES-256-GCM encrypted (same NYKST_BYOK_SECRET handling as BYOK
 * chat keys) in `user_agent_connections`. The plaintext is decrypted only
 * server-side, only to forward to the Fly agent runner for that user's own
 * run, and is never returned to the browser, logged, or included in a job
 * result. Without a connection, operator keys remain the fallback.
 */

export type AgentConnectionKind = "claude" | "codex" | "cursor" | "opencode" | "gemini" | "qwen";
export type AgentCredentialKind = "subscription" | "api_key";

export const CONNECTABLE_AGENTS: AgentConnectionKind[] = [
  "claude",
  "codex",
  "cursor",
  "gemini",
  "qwen",
  "opencode",
];

export function isConnectableAgent(value: unknown): value is AgentConnectionKind {
  return (
    value === "claude" ||
    value === "codex" ||
    value === "cursor" ||
    value === "opencode" ||
    value === "gemini" ||
    value === "qwen"
  );
}

/** Providers offered for OpenCode connections (env names per models.dev). */
export const OPENCODE_PROVIDERS = [
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "openrouter",
  "groq",
  "xai",
  "mistral",
  "moonshotai",
  "alibaba",
  "zai",
  "opencode",
] as const;
export type OpenCodeProvider = (typeof OPENCODE_PROVIDERS)[number];

export function isOpenCodeProvider(value: unknown): value is OpenCodeProvider {
  return typeof value === "string" && (OPENCODE_PROVIDERS as readonly string[]).includes(value);
}

export function isCredentialKind(value: unknown): value is AgentCredentialKind {
  return value === "subscription" || value === "api_key";
}

export class AgentConnectionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Which credential kinds each agent accepts, and the env var Napier's Rust
 * runner will set from it. Single source of truth shared by the connect
 * route (validation) and the run proxy (forwarding).
 */
export const AGENT_CREDENTIAL_SPEC: Record<
  AgentConnectionKind,
  {
    label: string;
    envVar: Record<AgentCredentialKind, string | null>;
    /** Codex: a subscription credential may be a token OR an auth.json file. */
    subscriptionAcceptsAuthJson?: boolean;
  }
> = {
  claude: {
    label: "Claude Code",
    envVar: { subscription: "CLAUDE_CODE_OAUTH_TOKEN", api_key: "ANTHROPIC_API_KEY" },
  },
  codex: {
    label: "Codex",
    envVar: { subscription: "CODEX_ACCESS_TOKEN", api_key: "OPENAI_API_KEY" },
    subscriptionAcceptsAuthJson: true,
  },
  cursor: {
    label: "Cursor",
    // No subscription kind: null means "kind not offered for this agent".
    envVar: { subscription: null, api_key: "CURSOR_API_KEY" },
  },
  opencode: {
    label: "OpenCode",
    // Provider API key only; the provider is recorded inside the encrypted
    // credential JSON. No subscription kind.
    envVar: {
      subscription: null,
      api_key: "ANTHROPIC_API_KEY or OPENAI_API_KEY or DEEPSEEK_API_KEY or …",
    },
  },
  gemini: {
    label: "Gemini CLI",
    envVar: { subscription: null, api_key: "GEMINI_API_KEY" },
  },
  qwen: {
    label: "Qwen Code",
    // Qwen Code reads the DashScope key via OPENAI_API_KEY (--auth-type openai).
    envVar: { subscription: null, api_key: "OPENAI_API_KEY" },
  },
};

function hasControlOrWhitespace(value: string): boolean {
  return /[\s]/.test(value);
}

/**
 * Validates a credential for (agent, kind) and returns the trimmed value to
 * store. Deliberately loose about prefixes (providers rotate formats) but
 * strict about kinds an agent cannot use and about whitespace/control
 * smuggling in single-token credentials. Codex auth.json is JSON and may
 * contain whitespace; it must parse and carry a real token.
 */
export function validateAgentCredential(
  agent: AgentConnectionKind,
  kind: AgentCredentialKind,
  raw: unknown,
): string {
  const spec = AGENT_CREDENTIAL_SPEC[agent];
  if (!spec.envVar[kind]) {
    throw new AgentConnectionError(
      agent === "cursor"
        ? "Cursor connects with an API key (Dashboard → API Keys). There is no Cursor subscription-token option for headless runs."
        : agent === "opencode"
          ? "OpenCode connects with a provider API key (Anthropic, OpenAI, Google, DeepSeek, …). Subscription tokens cannot be used through OpenCode (Anthropic disallows Claude subscription use via third-party tools)."
          : agent === "gemini"
            ? "Gemini CLI connects with an AI Studio API key for headless runs. Google-account OAuth login is interactive and cannot be pasted here."
            : agent === "qwen"
              ? "Qwen Code connects with a DashScope API key for headless runs. Qwen OAuth/subscription login is interactive and cannot be pasted here."
              : `${spec.label} does not accept a ${kind} credential here.`,
      400,
    );
  }
  if (typeof raw !== "string") {
    throw new AgentConnectionError("Paste your credential first.", 400);
  }
  const value = raw.trim();
  if (!value) throw new AgentConnectionError("Paste your credential first.", 400);

  if (agent === "codex" && kind === "subscription" && value.startsWith("{")) {
    if (value.length > 64 * 1024)
      throw new AgentConnectionError("That auth.json looks too large — paste the file as-is.", 400);
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new AgentConnectionError(
        "That does not parse as JSON. Paste either a Codex access token, or the full contents of ~/.codex/auth.json.",
        400,
      );
    }
    const record = parsed as Record<string, unknown>;
    const tokens = record["tokens"] as Record<string, unknown> | undefined;
    const hasChatGptToken =
      typeof tokens?.["access_token"] === "string" && tokens["access_token"].length > 0;
    const hasApiKey =
      typeof record["openai_api_key"] === "string" && record["openai_api_key"].length > 0;
    if (!hasChatGptToken && !hasApiKey) {
      throw new AgentConnectionError(
        "That auth.json contains no access token. Run `codex login` on your own machine first, then copy ~/.codex/auth.json.",
        400,
      );
    }
    return value;
  }

  if (agent === "opencode" && kind === "api_key") {
    // Stored shape: {"provider":"<id>","key":"..."} — the provider decides
    // which env var the Rust runner sets for the process.
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new AgentConnectionError(
        "Choose the OpenCode provider (Anthropic or OpenAI), then paste that provider's API key.",
        400,
      );
    }
    const record = parsed as Record<string, unknown>;
    const provider = typeof record["provider"] === "string" ? record["provider"].toLowerCase() : "";
    const key = typeof record["key"] === "string" ? record["key"].trim() : "";
    if (!isOpenCodeProvider(provider)) {
      throw new AgentConnectionError(
        "Choose one of the offered OpenCode providers (Anthropic, OpenAI, Google, DeepSeek, OpenRouter, Groq, xAI, Mistral, Moonshot, Alibaba, Z.AI, OpenCode).",
        400,
      );
    }
    if (key.length < 12 || key.length > 8192 || hasControlOrWhitespace(key)) {
      throw new AgentConnectionError(
        "That API key looks incomplete. Paste the full key exactly as issued — one line, no spaces.",
        400,
      );
    }
    return JSON.stringify({ provider, key });
  }

  if (value.length < 12 || value.length > 8192 || hasControlOrWhitespace(value)) {
    throw new AgentConnectionError(
      "That credential looks incomplete. Paste the full token/key exactly as issued — one line, no spaces.",
      400,
    );
  }
  return value;
}

/** True when a Codex subscription credential is an auth.json document. */
export function isCodexAuthJson(credential: string): boolean {
  return credential.trim().startsWith("{");
}

export function credentialLast4(credential: string): string {
  if (isCodexAuthJson(credential)) {
    try {
      const parsed = JSON.parse(credential) as Record<string, unknown>;
      const tokens = parsed["tokens"] as Record<string, unknown> | undefined;
      const token =
        (typeof tokens?.["access_token"] === "string" ? tokens["access_token"] : undefined) ??
        (typeof parsed["openai_api_key"] === "string" ? parsed["openai_api_key"] : undefined) ??
        // OpenCode stored shape: {"provider":"<id>","key":"..."}
        (typeof parsed["key"] === "string" ? parsed["key"] : undefined);
      return token ? token.slice(-4) : "auth";
    } catch {
      return "auth";
    }
  }
  return credential.slice(-4);
}

/* ---------------- storage (service role only, RLS locked down) ---------------- */

// The table is newer than the generated Supabase types.
type Table = {
  select(columns: string): Selectable;
  upsert(
    row: unknown,
    options: { onConflict: string },
  ): Promise<{ error: { message: string } | null }>;
  delete(): Table;
  eq(column: string, value: string): Table;
  maybeSingle(): Promise<{
    data: Record<string, unknown> | null;
    error: { message: string } | null;
  }>;
  then: Promise<{ error: { message: string } | null }>["then"];
};

type Selectable = {
  eq(column: string, value: string): Selectable;
  maybeSingle(): Promise<{
    data: Record<string, unknown> | null;
    error: { message: string } | null;
  }>;
  then: Promise<{
    data: Record<string, unknown>[] | null;
    error: { message: string } | null;
  }>["then"];
};

const COLUMNS = "agent, credential_kind, key_ciphertext, key_last4, updated_at";

// Synchronous on purpose: Table is thenable, so `await`ing a helper that
// returns it would unwrap to the query result type instead of the table.
function connectionsTable(): Table {
  return (supabaseAdmin as unknown as { from(name: string): Table }).from("user_agent_connections");
}

function storageError(error: { message: string } | null, action: string): AgentConnectionError {
  const message = error?.message ?? "";
  if (
    /user_agent_connections|schema cache|does not exist|Could not find the table/i.test(message)
  ) {
    return new AgentConnectionError(
      "Agent connections storage is not ready yet. Apply the latest agent-connection migrations in Supabase (20261213000000_user_agent_connections.sql, then 20261214000000_opencode_agent_connections.sql), then retry.",
      503,
    );
  }
  return new AgentConnectionError(
    `Could not ${action} your agent connection. Please try again.`,
    502,
  );
}

export type AgentConnectionStatus = {
  agent: AgentConnectionKind;
  credentialKind: AgentCredentialKind;
  last4: string;
  updatedAt: string | null;
};

export async function listAgentConnections(userId: string): Promise<AgentConnectionStatus[]> {
  const table = connectionsTable();
  const { data, error } = await table
    .select(COLUMNS)
    .eq("auth_provider", "github")
    .eq("provider_user_id", userId);
  if (error) throw storageError(error, "read");
  return (data ?? [])
    .filter((row) => isConnectableAgent(row["agent"]) && isCredentialKind(row["credential_kind"]))
    .map((row) => ({
      agent: row["agent"] as AgentConnectionKind,
      credentialKind: row["credential_kind"] as AgentCredentialKind,
      last4: String(row["key_last4"] ?? ""),
      updatedAt: (row["updated_at"] as string | null) ?? null,
    }));
}

export async function saveAgentConnection(
  userId: string,
  agent: AgentConnectionKind,
  kind: AgentCredentialKind,
  credential: string,
): Promise<{ last4: string }> {
  const last4 = credentialLast4(credential);
  const table = connectionsTable();
  const { error } = await table.upsert(
    {
      provider_user_id: userId,
      auth_provider: "github",
      agent,
      credential_kind: kind,
      key_ciphertext: encryptKey(credential),
      key_last4: last4,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "auth_provider,provider_user_id,agent" },
  );
  if (error) throw storageError(error, "save");
  return { last4 };
}

export async function deleteAgentConnection(
  userId: string,
  agent: AgentConnectionKind,
): Promise<void> {
  const table = connectionsTable();
  const result = await table
    .delete()
    .eq("auth_provider", "github")
    .eq("provider_user_id", userId)
    .eq("agent", agent);
  const error = (result as unknown as { error?: { message: string } | null }).error;
  if (error) throw storageError(error, "remove");
}

export type StoredAgentCredential = {
  agent: AgentConnectionKind;
  credentialKind: AgentCredentialKind;
  /** Decrypted plaintext. Server-only: forward to Fly for the owner's run, never to a browser. */
  credential: string;
  last4: string;
};

/**
 * Loads (and decrypts) one agent connection for a run. Returns null when the
 * user has not connected that agent — the caller then falls back to the
 * operator key explicitly, or fails closed naming the missing connection.
 * Storage failures throw (503 when the table is missing) rather than being
 * mistaken for "not connected".
 */
export async function loadAgentCredential(
  userId: string,
  agent: unknown,
): Promise<StoredAgentCredential | null> {
  if (!isConnectableAgent(agent)) return null;
  const table = connectionsTable();
  const { data, error } = await table
    .select(COLUMNS)
    .eq("auth_provider", "github")
    .eq("provider_user_id", userId)
    .eq("agent", agent)
    .maybeSingle();
  if (error) throw storageError(error, "read");
  if (!data) return null;
  const kind = data["credential_kind"];
  if (!isCredentialKind(kind)) return null;
  try {
    return {
      agent,
      credentialKind: kind,
      credential: decryptKey(String(data["key_ciphertext"])),
      last4: String(data["key_last4"] ?? ""),
    };
  } catch {
    throw new AgentConnectionError(
      "Your stored agent credential could not be decrypted. Disconnect and connect it again.",
      502,
    );
  }
}

export { currentUserId };
