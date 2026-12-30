export type IssueArtifactRef = {
  workspaceId: string;
  repo: string;
  number: string;
};

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): string | null {
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function encodeIssueArtifactId(ref: IssueArtifactRef): string {
  return `issue_${toBase64Url(JSON.stringify({ w: ref.workspaceId, r: ref.repo, n: ref.number }))}`;
}

export function parseIssueArtifactId(id: string): IssueArtifactRef | null {
  if (!id.startsWith("issue_")) return null;
  const decoded = fromBase64Url(id.slice("issue_".length));
  if (!decoded) return null;
  try {
    const obj = JSON.parse(decoded) as { w?: unknown; r?: unknown; n?: unknown };
    const workspaceId = typeof obj.w === "string" ? obj.w.trim() : "";
    const repo = typeof obj.r === "string" ? obj.r.trim() : "";
    const number = typeof obj.n === "string" ? obj.n.trim() : "";
    if (!workspaceId || !repo || !number) return null;
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return null;
    if (!/^[A-Za-z0-9_.-]+$/.test(number)) return null;
    return { workspaceId, repo, number };
  } catch {
    return null;
  }
}

export function issueArtifactTitle(ref: IssueArtifactRef): string {
  return `${ref.repo} #${ref.number}`;
}
