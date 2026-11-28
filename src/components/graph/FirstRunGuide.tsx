import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Sparkles, X } from "lucide-react";
import { completedSteps } from "@/lib/analytics";

const STEPS = [
  { id: "repo_loaded", label: "Connect and map a repository", hint: "Start from the home page." },
  { id: "agent_run_started", label: "Run Co Work agents", hint: "Use the Co Work tab in the right panel." },
  { id: "change_reviewed", label: "Review a code change", hint: "Write code, then open Before You Change." },
  { id: "workspace_opened", label: "Open the company workspace", hint: "Bring teammates into one graph." },
] as const;

const DISMISS_KEY = "nykst.firstrun.dismissed";

function isDismissed() {
  if (typeof localStorage === "undefined") return true;
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return true;
  }
}

export function FirstRunGuide({ hasSnapshot }: { hasSnapshot: boolean }) {
  const [steps, setSteps] = useState<Set<string>>(() => completedSteps());
  const [dismissed, setDismissed] = useState(isDismissed);

  useEffect(() => {
    const refresh = () => setSteps(completedSteps());
    window.addEventListener("nykst:activation", refresh);
    return () => window.removeEventListener("nykst:activation", refresh);
  }, []);

  if (dismissed) return null;
  const done = STEPS.filter((step) => steps.has(step.id)).length;
  if (done === STEPS.length) return null;

  const next = STEPS.find((step) => !steps.has(step.id));
  const cta =
    !hasSnapshot ? (
      <Link
        to="/"
        className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold"
      >
        Map a repository <ArrowRight className="size-3" />
      </Link>
    ) : !steps.has("workspace_opened") ? (
      <Link
        to="/team"
        search={{ workspaceId: undefined }}
        className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold"
      >
        Open workspace <ArrowRight className="size-3" />
      </Link>
    ) : (
      <span className="text-muted-foreground text-[10px]">{next?.hint}</span>
    );

  return (
    <div className="border-border bg-card/95 fixed bottom-4 left-4 z-30 w-[min(320px,calc(100vw-2rem))] rounded-2xl border p-3 shadow-2xl backdrop-blur-xl">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="text-primary size-3.5" />
          <div>
            <p className="text-[11px] font-semibold">Your first run</p>
            <p className="text-muted-foreground text-[10px]">
              {done} of {STEPS.length} complete
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Dismiss first-run guide"
          onClick={() => {
            try {
              localStorage.setItem(DISMISS_KEY, "1");
            } catch {
              /* ignore */
            }
            setDismissed(true);
          }}
          className="text-muted-foreground hover:text-foreground rounded-md p-1 transition-colors"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-2.5 space-y-1.5">
        {STEPS.map((step) => {
          const complete = steps.has(step.id);
          return (
            <div key={step.id} className="flex items-center gap-2 text-[11px]">
              <span
                className={`grid size-4 shrink-0 place-items-center rounded-full border ${
                  complete ? "border-primary bg-primary/15 text-primary" : "border-border text-transparent"
                }`}
              >
                <Check className="size-2.5" />
              </span>
              <span className={complete ? "text-muted-foreground line-through" : ""}>
                {step.label}
              </span>
            </div>
          );
        })}
      </div>
      <div className="border-border mt-2.5 flex items-center justify-between gap-2 border-t pt-2.5">
        <span className="text-muted-foreground text-[10px]">Next: {next?.hint}</span>
        {cta}
      </div>
    </div>
  );
}
