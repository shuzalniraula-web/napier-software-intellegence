import { useState } from "react";
import { Copy } from "lucide-react";
import {
  plainEnglish,
  workFileText,
  type AgentWorkArtifact,
} from "@/lib/agent-work";

/** The work behind an agent's answer — evidence, sources and any code it wrote. */
export function AgentWorkFile({
  artifact,
  answer,
}: {
  artifact: AgentWorkArtifact;
  answer: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(workFileText(artifact, answer));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <details className="border-border bg-background/50 mt-2 rounded-lg border">
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer px-2.5 py-1.5 text-[10px] font-medium">
        Work file · {artifact.evidence.length} evidence · {artifact.sources.length} files
        {artifact.code.length ? ` · ${artifact.code.length} code` : ""}
      </summary>
      <div className="border-border space-y-2.5 border-t px-2.5 py-2.5">
        <div>
          <p className="text-primary font-mono text-[9px] uppercase tracking-wider">Answer</p>
          <p className="text-muted-foreground mt-1 whitespace-pre-wrap text-[11px] leading-relaxed">
            {plainEnglish(answer)}
          </p>
        </div>
        <div>
          <p className="text-primary font-mono text-[9px] uppercase tracking-wider">
            What this agent used
          </p>
          {artifact.evidence.length ? (
            <ul className="mt-1 space-y-1">
              {artifact.evidence.map((item) => (
                <li key={item.pillar} className="text-muted-foreground text-[10px] leading-relaxed">
                  <span className="text-foreground font-medium">{item.pillar}</span> · {item.summary}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground mt-1 text-[10px]">
              No structured evidence was supplied to this agent.
            </p>
          )}
        </div>
        {artifact.sources.length > 0 && (
          <div>
            <p className="text-primary font-mono text-[9px] uppercase tracking-wider">Source files</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {artifact.sources.map((path) => (
                <span key={path} className="border-border bg-surface rounded border px-1.5 py-0.5 font-mono text-[9px]">
                  {path}
                </span>
              ))}
            </div>
          </div>
        )}
        {artifact.code.map((code, index) => (
          <div key={index}>
            <p className="text-primary font-mono text-[9px] uppercase tracking-wider">Code</p>
            <pre className="border-border bg-background mt-1 max-h-48 overflow-auto rounded border p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap">
              {code}
            </pre>
          </div>
        ))}
        <p className="text-muted-foreground text-[9px] leading-relaxed">{artifact.note}</p>
        <button
          type="button"
          onClick={() => void copy()}
          className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[10px]"
        >
          <Copy className="size-3" /> {copied ? "Copied" : "Copy work file"}
        </button>
      </div>
    </details>
  );
}
