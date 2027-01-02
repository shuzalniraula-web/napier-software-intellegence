import { ArrowLeft, ExternalLink } from "lucide-react";

/**
 * SymbolDetail — the calm one-step-deeper view for anything clickable in
 * Code Analysis (a file, a function, a class, or a blast-risk dependent).
 *
 * One simple question gets one simple answer: what is this, which file owns
 * it, what does it touch, and where exactly in the file does it live.
 * All data comes from the real analyzed snapshot — nothing invented.
 */
export type SymbolDetailTarget = {
  kind: "file" | "function" | "class" | "dependent";
  name: string;
  path: string;
  repo?: string;
  via?: string;
  line?: number;
};

export type SymbolFileInfo = {
  path: string;
  exports: string[];
  functions: string[];
  classes: string[];
  importsCount: number;
  dependentsCount: number;
  dependents?: string[];
  dependencies?: string[];
  role?: string;
};

function githubBlob(repo: string | undefined, branchHint: string | undefined, path: string, line?: number) {
  if (!repo || !path) return undefined;
  const branch = branchHint && branchHint !== "main" ? branchHint : "main";
  const base = `https://github.com/${repo}/blob/${branch}/${path}`;
  return line ? `${base}#L${line}` : base;
}

export function SymbolDetail({
  target,
  file,
  repositoryFullName,
  branch,
  onBack,
  onOpenFile,
}: {
  target: SymbolDetailTarget;
  file?: SymbolFileInfo | null;
  repositoryFullName?: string;
  branch?: string;
  onBack: () => void;
  onOpenFile: (path: string) => void;
}) {
  const kindLabel =
    target.kind === "function"
      ? "Function"
      : target.kind === "class"
        ? "Class"
        : target.kind === "dependent"
          ? "Depends on this"
          : "File";
  const repo = target.repo ?? repositoryFullName;
  const blobUrl = githubBlob(repo, branch, target.path, target.line);

  return (
    <div className="space-y-4" role="region" aria-label={`${kindLabel} detail`}>
      <button
        type="button"
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium transition-colors"
      >
        <ArrowLeft className="size-3.5" /> Back to Code Analysis
      </button>

      <section className="border-border bg-card/50 rounded-2xl border p-5">
        <p className="text-primary font-mono text-[10px] tracking-normal">{kindLabel.toUpperCase()}</p>
        <h2 className="mt-2 break-all font-mono text-xl font-semibold tracking-tight">{target.name}</h2>
        <p className="text-muted-foreground mt-1 break-all font-mono text-xs">
          {target.path}
          {target.line ? ` · line ${target.line}` : ""}
          {target.via ? ` · ${target.via}` : ""}
        </p>
        {target.kind === "dependent" && (
          <p className="text-muted-foreground mt-3 text-[13px] leading-relaxed">
            This file depends on the inspected domain — changing that contract can break it.
            Open it to see exactly how it uses the shared code.
          </p>
        )}
      </section>

      {file ? (
        <section className="border-border bg-card/50 space-y-4 rounded-2xl border p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <p className="text-muted-foreground text-[11px] font-semibold">Imports</p>
              <p className="mt-1 text-lg font-semibold">{file.importsCount}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-[11px] font-semibold">Dependents</p>
              <p className="mt-1 text-lg font-semibold">{file.dependentsCount}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-[11px] font-semibold">Role</p>
              <p className="mt-1 text-lg font-semibold">{file.role ?? "—"}</p>
            </div>
          </div>

          {file.exports.length > 0 && (
            <div>
              <p className="text-muted-foreground text-[11px] font-semibold">
                Exports ({file.exports.length})
              </p>
              <p className="mt-1.5 break-words font-mono text-[12px] leading-relaxed">
                {file.exports.slice(0, 20).join(", ")}
                {file.exports.length > 20 ? ` … +${file.exports.length - 20} more` : ""}
              </p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-muted-foreground text-[11px] font-semibold">
                Functions ({file.functions.length})
              </p>
              {file.functions.length ? (
                <ul className="mt-1.5 space-y-1 font-mono text-[12px]">
                  {file.functions.slice(0, 12).map((fn, i) => (
                    <li key={`${fn}-${i}`} className={fn === target.name && target.kind === "function" ? "text-primary font-semibold" : ""}>
                      {fn}
                    </li>
                  ))}
                  {file.functions.length > 12 && (
                    <li className="text-muted-foreground">+{file.functions.length - 12} more</li>
                  )}
                </ul>
              ) : (
                <p className="text-muted-foreground mt-1.5 text-xs">None extracted.</p>
              )}
            </div>
            <div>
              <p className="text-muted-foreground text-[11px] font-semibold">
                Classes ({file.classes.length})
              </p>
              {file.classes.length ? (
                <ul className="mt-1.5 space-y-1 font-mono text-[12px]">
                  {file.classes.slice(0, 12).map((cls, i) => (
                    <li key={`${cls}-${i}`} className={cls === target.name && target.kind === "class" ? "text-primary font-semibold" : ""}>
                      {cls}
                    </li>
                  ))}
                  {file.classes.length > 12 && (
                    <li className="text-muted-foreground">+{file.classes.length - 12} more</li>
                  )}
                </ul>
              ) : (
                <p className="text-muted-foreground mt-1.5 text-xs">None extracted.</p>
              )}
            </div>
          </div>

          {(file.dependents?.length ?? 0) > 0 && (
            <div>
              <p className="text-muted-foreground text-[11px] font-semibold">
                Who uses this file ({file.dependentsCount})
              </p>
              <ul className="mt-1.5 space-y-1 font-mono text-[12px]">
                {(file.dependents ?? []).slice(0, 10).map((d, i) => (
                  <li key={`${d}-${i}`}>
                    <button
                      type="button"
                      onClick={() => onOpenFile(d)}
                      className="hover:text-primary break-all text-left transition-colors"
                    >
                      {d}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : (
        <section className="border-border bg-card/50 rounded-2xl border p-5">
          <p className="text-muted-foreground text-[13px] leading-relaxed">
            No analyzed file matches this path in the current snapshot — it may be outside the
            analyzed set. Nothing is invented here.
          </p>
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onOpenFile(target.path)}
          className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-semibold transition-opacity hover:opacity-90"
        >
          Open this file in Code Analysis
        </button>
        {blobUrl && (
          <a
            href={blobUrl}
            target="_blank"
            rel="noreferrer"
            className="border-border hover:bg-surface-2 inline-flex items-center gap-2 rounded-full border px-5 py-2.5 text-[13px] font-semibold transition-colors"
          >
            View on GitHub <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}
