import { ArrowLeft } from "lucide-react";

/**
 * SingleIssuePaper — the single-repo /graph issue click-detail.
 *
 * Visual target: the calm, light "issue document" design (title → file ·
 * severity → What broke / Why it broke / Root cause → grouped Dependencies
 * card → Failure pattern → code). It is a self-contained light surface so it
 * stays readable inside the dark graph panel.
 *
 * Honesty rule: every sentence is real issue/evidence/graph data or an
 * explicit Unverified / not-recorded state. Sample narrative from design
 * mockups is NEVER copied in.
 */

type AnyRecord = Record<string, any>;

const TRACE_RE = /commit|pull request|#\d+|\bci\b|trace|[0-9a-f]{7,}/i;

function basename(p: string): string {
  const clean = String(p).replace(/\\/g, "/").replace(/^\.\//, "");
  const parts = clean.split("/");
  return parts[parts.length - 1] || clean;
}

function Chip({ children, mono = true }: { children: React.ReactNode; mono?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-[11px] text-neutral-700 ${
        mono ? "font-mono" : ""
      }`}
    >
      {children}
    </span>
  );
}

function Row({
  label,
  count,
  children,
}: {
  label: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <span className="shrink-0 text-[14px] text-neutral-500">
        {label}
        {typeof count === "number" ? ` · ${count}` : ""}
      </span>
      <div className="flex flex-wrap gap-1.5 sm:justify-end">{children}</div>
    </div>
  );
}

function Narrative({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <p className="mb-2 text-[13px] font-medium text-neutral-500">{label}</p>
      <div className="rounded-2xl border border-neutral-200 bg-white px-6 py-5">
        <div className="text-[15px] leading-[1.65] text-neutral-900">{children}</div>
      </div>
    </section>
  );
}

export function SingleIssuePaper({
  view,
  detail,
  onBack,
}: {
  view: AnyRecord;
  detail?: AnyRecord | null;
  onBack: () => void;
}) {
  const issue = detail?.issue ?? null;
  const title: string = issue?.title ?? view?.title ?? "Issue";
  const number: string = issue?.number ?? view?.number ?? "";
  const url: string = issue?.url ?? view?.url ?? "";
  const severity: string =
    detail?.impact?.level ?? view?.severity ?? "Moderate";

  const touched: string[] =
    Array.isArray(detail?.touchedPaths) && detail.touchedPaths.length
      ? detail.touchedPaths
      : Array.isArray(view?.files)
        ? view.files
        : [];
  const files = touched.map((p) => String(p).replace(/^\.\//, ""));
  const primaryFile = files[0] ?? null;

  const domains: string[] = Array.isArray(detail?.areas)
    ? detail.areas.map((a: AnyRecord) => a?.area).filter(Boolean)
    : [];
  const services: string[] = Array.isArray(detail?.dependencies?.services)
    ? detail.dependencies.services
    : [];
  const dataFields: string[] = Array.isArray(detail?.dataContracts)
    ? detail.dataContracts
    : [];

  const directCount: number =
    detail?.dependencies?.directCount ?? detail?.impact?.runtimeDependents ?? 0;
  const crossCount: number = detail?.organizationImpact?.totalImporters ?? 0;
  const connected = directCount + crossCount;

  const commits: AnyRecord[] = Array.isArray(detail?.linkedCommits) ? detail.linkedCommits : [];
  const pulls: AnyRecord[] = Array.isArray(detail?.linkedPulls) ? detail.linkedPulls : [];
  const verified: boolean =
    Boolean(detail?.causal?.verified) || commits.length > 0 || pulls.length > 0;

  const body: string = (issue?.body ?? "").trim();
  const evidence: string = typeof view?.evidence === "string" ? view.evidence : "";
  const whatBroke =
    body.split(/\n\s*\n/)[0]?.slice(0, 320) ||
    detail?.impact?.verdict ||
    evidence ||
    title;
  const why: string =
    detail?.causal?.why ??
    (evidence && TRACE_RE.test(evidence) ? evidence : "Unverified — no linked commit or CI trace yet.");

  const severityPill =
    severity === "Critical"
      ? "border-rose-200 bg-rose-50 text-rose-600"
      : severity === "High"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-neutral-200 bg-neutral-50 text-neutral-600";

  return (
    <div className="-mx-1 my-1 overflow-hidden rounded-[22px] bg-[#f6f6f3] text-neutral-900 shadow-sm ring-1 ring-black/5">
      <div className="mx-auto max-w-[860px] px-6 py-10 sm:px-12 sm:py-14">
        <button
          type="button"
          onClick={onBack}
          className="mb-8 inline-flex items-center gap-1.5 text-[14px] font-medium text-blue-600 transition-opacity hover:opacity-75"
        >
          <ArrowLeft className="size-4" /> Open issues
        </button>

        <header className="mb-10">
          <h1 className="text-[34px] font-bold leading-[1.12] tracking-tight text-neutral-900 sm:text-[42px]">
            {title}
          </h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[13px] text-neutral-500">
            {primaryFile ? <span>{primaryFile}</span> : <span>repository issue</span>}
            <span aria-hidden className="text-neutral-300">·</span>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-sans text-[11px] font-semibold ${severityPill}`}
            >
              {severity}
            </span>
            {number ? (
              <>
                <span aria-hidden className="text-neutral-300">·</span>
                <span>#{number}</span>
              </>
            ) : null}
          </p>
        </header>

        <div className="space-y-8">
          <Narrative label="What broke">
            <p className="whitespace-pre-wrap">{whatBroke}</p>
          </Narrative>

          <Narrative label="Why it broke">
            <p>{why}</p>
          </Narrative>

          <Narrative label="Root cause">
            {verified ? (
              <div className="space-y-2">
                {commits.slice(0, 3).map((c) => (
                  <p key={c.sha} className="font-mono text-[12.5px] leading-relaxed">
                    {c.url ? (
                      <a href={c.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                        {String(c.sha).slice(0, 7)}
                      </a>
                    ) : (
                      String(c.sha).slice(0, 7)
                    )}
                    <span className="text-neutral-500"> — {c.message}</span>
                  </p>
                ))}
                {pulls.slice(0, 3).map((p) => (
                  <p key={p.number} className="font-mono text-[12.5px] leading-relaxed">
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                        PR #{p.number}
                      </a>
                    ) : (
                      `PR #${p.number}`
                    )}
                    <span className="text-neutral-500"> — {p.title}</span>
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-neutral-500">
                Unverified — no linked commit, pull request, or CI run is attached yet. Napier won’t invent a root cause.
              </p>
            )}
          </Narrative>

          <section>
            <p className="mb-3 text-[14px] font-medium text-neutral-500">
              Dependencies · connected to {connected} thing{connected === 1 ? "" : "s"}
            </p>
            <div className="divide-y divide-neutral-200 overflow-hidden rounded-2xl border border-neutral-200 bg-white">
              {dataFields.length > 0 && (
                <Row label="Data" count={dataFields.length}>
                  {dataFields.slice(0, 6).map((d, i) => (
                    <Chip key={`${d}-${i}`}>{d}</Chip>
                  ))}
                </Row>
              )}
              {domains.length > 0 && (
                <Row label="Domains" count={domains.length}>
                  {domains.slice(0, 6).map((d, i) => (
                    <Chip key={`${d}-${i}`} mono={false}>{d}</Chip>
                  ))}
                </Row>
              )}
              {services.length > 0 && (
                <Row label="Services" count={services.length}>
                  {services.slice(0, 12).map((s, i) => (
                    <Chip key={`${s}-${i}`}>{s}</Chip>
                  ))}
                </Row>
              )}
              <Row label="Files" count={files.length}>
                {files.length ? (
                  files.slice(0, 8).map((f, i) => (
                    <Chip key={`${f}-${i}`}>{basename(f)}</Chip>
                  ))
                ) : (
                  <span className="text-[12px] text-neutral-400">No traced files yet</span>
                )}
              </Row>
              <Row label="Dependents">
                <span className="text-[13px] font-medium text-neutral-800">
                  {directCount} direct{crossCount ? ` · ${crossCount} cross-repo` : ""}
                </span>
              </Row>
            </div>
          </section>

          <section>
            <p className="mb-2 text-[14px] font-medium text-neutral-500">Failure pattern</p>
            <div className="rounded-2xl border border-neutral-200 bg-white px-6 py-5">
              <p className="text-[15px] leading-relaxed text-neutral-700">
                No recurring failure pattern recorded for this issue yet. Patterns are derived only from resolved CI outcomes and linked traces.
              </p>
            </div>
          </section>

          <section>
            <p className="mb-2 text-[14px] font-medium text-neutral-500">Code behind it</p>
            <div className="rounded-2xl border border-neutral-200 bg-white px-6 py-5">
              {files.length ? (
                <div className="space-y-2">
                  {files.slice(0, 4).map((f) => (
                    <a
                      key={f}
                      href={url ? url.replace(/\/issues\/\d+$/, `/blob/HEAD/${f}`) : "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="block font-mono text-[12.5px] text-blue-600 hover:underline"
                    >
                      {f}
                    </a>
                  ))}
                  <p className="pt-1 text-[12px] text-neutral-400">
                    Open a file to view the current code. Napier shows real source via GitHub — it never invents a snippet.
                  </p>
                </div>
              ) : (
                <p className="text-[13px] text-neutral-400">
                  Link a commit/PR or run analysis to attach the exact code this issue touched.
                </p>
              )}
            </div>
          </section>

          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-neutral-900 px-5 py-2.5 text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              View on GitHub ↗
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
