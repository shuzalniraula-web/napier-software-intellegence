import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Boxes, Check, Cloud, Container, Github, Gitlab, Server, X } from "lucide-react";
import { bouncyOverlay, shouldDismissDrag, SPRING_TACTILE, tactile } from "@/lib/motion";

/**
 * Where does your code live? The first question Napier asks, because a company
 * rarely has all of its software in one place. GitHub is live today; the rest
 * are on the same road, and naming them means nobody assumes Napier is a
 * GitHub-only tool.
 */

type Provider = {
  id: string;
  name: string;
  blurb: string;
  icon: typeof Github;
  accent: string;
  ready: boolean;
};

const PROVIDERS: Provider[] = [
  {
    id: "github",
    name: "GitHub",
    blurb: "Public and private repos, Actions, Copilot — where most teams already are.",
    icon: Github,
    accent: "#22d3ee",
    ready: true,
  },
  {
    id: "gitlab",
    name: "GitLab",
    blurb: "One platform for CI/CD and security; runs in the cloud or on your own servers.",
    icon: Gitlab,
    accent: "#fbbf24",
    ready: false,
  },
  {
    id: "bitbucket",
    name: "Bitbucket",
    blurb: "Built into Jira and Confluence, with pipelines priced per build minute.",
    icon: Container,
    accent: "#60a5fa",
    ready: false,
  },
  {
    id: "azure",
    name: "Azure Repos",
    blurb: "Repos, boards and pipelines inside Azure DevOps, with Microsoft identity.",
    icon: Cloud,
    accent: "#a78bfa",
    ready: false,
  },
  {
    id: "gitea",
    name: "Self-hosted (Gitea)",
    blurb: "A lightweight git host you run yourself, so the code never leaves your servers.",
    icon: Server,
    accent: "#94a3b8",
    ready: false,
  },
  {
    id: "perforce",
    name: "Perforce Helix",
    blurb: "Versioning for huge binaries — art, audio, CAD and game assets.",
    icon: Boxes,
    accent: "#e879f9",
    ready: false,
  },
];

const REQUESTED_KEY = "Napier:requested-providers";

function readRequested(): string[] {
  try {
    const raw = localStorage.getItem(REQUESTED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

const cascade = {
  hidden: { opacity: 0, y: 18 },
  show: {
    opacity: 1,
    y: 0,
    transition: { type: "spring" as const, stiffness: 120, damping: 18 },
  },
};

const cascadeParent = {
  hidden: {},
  show: { transition: { staggerChildren: 0.035, delayChildren: 0.04 } },
};

export function ProviderPicker({
  open,
  onClose,
  onPickGithub,
}: {
  open: boolean;
  onClose: () => void;
  onPickGithub: () => void;
}) {
  const [requested, setRequested] = useState<string[]>(() => readRequested());

  const markRequested = (id: string) => {
    if (requested.includes(id)) return;
    const next = [...requested, id];
    setRequested(next);
    try {
      localStorage.setItem(REQUESTED_KEY, JSON.stringify(next));
    } catch {
      // A private browser with storage disabled still gets the confirmation.
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={SPRING_TACTILE}
          className="fixed inset-0 z-[130] flex items-center justify-center bg-[#06070a]/80 p-4 backdrop-blur-md"
          onClick={onClose}
          role="presentation"
        >
          <motion.div
            variants={bouncyOverlay}
            initial="hidden"
            animate="visible"
            exit="exit"
            drag="y"
            dragElastic={0.2}
            dragConstraints={{ top: 0, bottom: 0 }}
            onDragEnd={(_, info) => {
              if (shouldDismissDrag(_, info)) onClose();
            }}
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Choose where your code lives"
            className="premium-panel Napier-surface w-full max-w-2xl cursor-grab overflow-hidden rounded-[26px] p-6 active:cursor-grabbing sm:p-8"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[10px] font-semibold tracking-[0.28em] text-cyan-300/90 uppercase">
                  Where your code lives
                </p>
                <h2 className="font-display mt-2 text-[1.75rem] leading-[1.1] font-semibold tracking-[-0.02em] text-foreground">
                  Pick your source
                </h2>
                <p className="text-muted-foreground mt-2 max-w-md text-[13px] leading-relaxed">
                  A company's software rarely lives in one place. GitHub is live today — the rest
                  are joining, and Napier reads the same git primitives everywhere.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close provider picker"
                className="text-muted-foreground hover:text-foreground rounded-lg p-1.5 transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>

            <motion.div
              variants={cascadeParent}
              initial="hidden"
              animate="show"
              className="mt-6 grid gap-2.5 sm:grid-cols-2"
            >
              {PROVIDERS.map((provider) => {
                const Icon = provider.icon;
                const isRequested = requested.includes(provider.id);
                return (
                  <motion.button
                    key={provider.id}
                    variants={cascade}
                    type="button"
                    onClick={() => (provider.ready ? onPickGithub() : markRequested(provider.id))}
                    {...tactile}
                    className="group flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-left hover:border-white/25 hover:bg-white/[0.06]"
                  >
                    <span
                      className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-white/10"
                      style={{ backgroundColor: `${provider.accent}1f`, color: provider.accent }}
                    >
                      <Icon className="size-4.5" strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-foreground">
                          {provider.name}
                        </span>
                        {provider.ready ? (
                          <span className="rounded-full bg-cyan-300/15 px-2 py-0.5 text-[9px] font-semibold tracking-wide text-cyan-300 uppercase">
                            Ready
                          </span>
                        ) : isRequested ? (
                          <span className="flex items-center gap-1 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[9px] font-semibold tracking-wide text-emerald-300 uppercase">
                            <Check className="size-2.5" /> On the list
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-[9px] font-medium tracking-wide uppercase">
                            Joining soon
                          </span>
                        )}
                      </span>
                      <span className="text-muted-foreground mt-1 block text-[11px] leading-relaxed">
                        {provider.blurb}
                      </span>
                    </span>
                  </motion.button>
                );
              })}
            </motion.div>

            <p className="text-muted-foreground mt-5 border-t border-white/10 pt-4 text-[10px] leading-relaxed">
              {requested.length
                ? `Thanks — ${requested.length} ${requested.length === 1 ? "provider is" : "providers are"} on your list. They join the queue in the order teams ask for them.`
                : "Not on the list? Tell us which one your company uses — it moves up the queue."}
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
