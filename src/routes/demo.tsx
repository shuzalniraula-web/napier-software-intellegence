import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  FileCode2,
  GitBranch,
  Network,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A walkthrough that shows what Napier does with real, stored evidence —
 * not a marketing page. Every step is a real page in the product with real
 * data. A visitor can literally click through the five pillars.
 */
export const Route = createFileRoute("/demo")({
  head: () => ({
    meta: [
      { title: "See how Napier works — live demo" },
      {
        name: "description",
        content:
          "Click through Napier's five pillars with real data from Napier's own repository: the map, impact, blast radius, consequence memory and the agent surface.",
      },
    ],
  }),
  component: DemoPage,
});

const STEPS = [
  {
    id: "map",
    n: 1,
    icon: GitBranch,
    title: "See the map",
    question: "Where is the problem, really?",
    body: "Start at the code map. Repositories, areas, folders and files — connected by real imports, not a diagram someone drew. Open a node and read what is inside it.",
    cta: "Open the graph",
    to: "/graph",
    detail: "391 source files · 1,001 import edges · 10 services in Napier's own repository",
  },
  {
    id: "impact",
    n: 2,
    icon: ShieldAlert,
    title: "See the impact",
    question: "What actually broke, and why?",
    body: "Every recorded failure, ranked. Click one to see its root cause from company memory, when it happened, who depends on the code, the commits and pull requests behind it, and the deterministic checklist before you change it.",
    cta: "Open impact explorer",
    to: "/impact",
    detail: "Root cause · dependencies · recurrence · blast radius · checklist",
  },
  {
    id: "issue",
    n: 3,
    icon: FileCode2,
    title: "Open an issue",
    question: "Which part of my system is this in?",
    body: "Click an open issue. It opens a new page: the file and its code on the left; on the right — where it lives (DATA / SRC / INFRA / TEST), why it broke, when it happened, what depends on it, and the same Impact layout you just saw.",
    cta: "See a real issue detail",
    to: "/issues/demo/1",
    detail: "No login needed — the demo reads Napier's own public repository",
  },
  {
    id: "past",
    n: 4,
    icon: ShieldCheck,
    title: "Check past errors",
    question: "Have we seen this before, and did we fix it?",
    body: "Just below the issue: past errors from the real outcome ledger. Red means UNSOLVED — no fix is stored. Green shows how it was fixed, by memory, locally, or by a model. Click any row for the same full detail.",
    cta: "Open the demo issue with past errors",
    to: "/issues/demo/1",
    detail: "3 recorded errors · 0 fixed · 3 UNSOLVED — from the real ledger",
  },
  {
    id: "heal",
    n: 5,
    icon: Wrench,
    title: "Heal the system",
    question: "Can it fix it?",
    body: "One shield. Napier reads the repository with one tarball request, the Rust engine traverses impact, rules name the bugs, remembered fixes are reused, and only what needs judgement goes to a model. Every fix becomes a reviewable pull request.",
    cta: "Open the healer",
    to: "/heal",
    detail: "Rust wasm impact traversal · deterministic rules · memory before model",
  },
];

function DemoPage() {
  const [active, setActive] = useState(0);
  const step = STEPS[active]!;
  const Icon = step.icon;

  return (
    <main className="bg-background text-foreground min-h-screen">
      <header className="border-border bg-background/95 sticky top-0 z-20 flex items-center justify-between border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="text-[13px] font-semibold tracking-normal">Napier</span>
          <span className="text-muted-foreground text-[11px]">· See how it works</span>
        </Link>
        <nav className="flex items-center gap-4 text-xs">
          <Link to="/graph" className="text-muted-foreground hover:text-foreground">
            Graph
          </Link>
          <Link to="/impact" className="text-muted-foreground hover:text-foreground">
            Impact
          </Link>
          <Link to="/" className="text-muted-foreground hover:text-foreground">
            Home
          </Link>
        </nav>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-24 sm:px-6">
        <p className="text-primary flex items-center gap-1.5 font-mono text-[10px] tracking-normal">
          <Play className="size-3" /> Live demo · real data
        </p>
        <h1 className="font-display mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Click through what Napier actually does.
        </h1>
        <p className="text-muted-foreground mt-3 text-[14px] leading-relaxed">
          Five steps. Every one opens a real page with real evidence from Napier's own repository —
          no invented numbers, no sample charts.
        </p>

        {/* step selector */}
        <div className="mt-7 flex flex-wrap gap-2">
          {STEPS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActive(index)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] transition-colors",
                index === active
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="font-mono text-[10px]">{item.n}</span> {item.title}
            </button>
          ))}
        </div>

        {/* current step */}
        <section className="border-border bg-card/50 mt-6 rounded-2xl border p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="border-primary/30 bg-primary/15 text-primary grid size-9 shrink-0 place-items-center rounded-lg border">
              <Icon className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-muted-foreground font-mono text-[10px]">
                Step {step.n} of {STEPS.length}
              </p>
              <h2 className="mt-0.5 text-lg font-semibold">{step.question}</h2>
            </div>
          </div>
          <p className="text-muted-foreground mt-4 text-[13px] leading-relaxed">{step.body}</p>
          <div className="border-border/60 bg-background/40 mt-4 rounded-lg border px-3 py-2">
            <p className="font-mono text-[10px]">{step.detail}</p>
          </div>
          <Link
            to={step.to}
            className="bg-primary text-primary-foreground mt-4 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold"
          >
            {step.cta} <ArrowRight className="size-3.5" />
          </Link>
        </section>

        {/* all steps at once, so a visitor sees the whole product */}
        <div className="mt-9">
          <h3 className="text-sm font-semibold">All five pillars</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {STEPS.map((item) => {
              const ItemIcon = item.icon;
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  className="border-border bg-card/40 hover:border-primary/40 rounded-xl border p-4 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <ItemIcon className="text-primary size-3.5" />
                    <span className="text-[12px] font-semibold">{item.title}</span>
                  </div>
                  <p className="text-muted-foreground mt-1.5 text-[11px] leading-relaxed">
                    {item.question}
                  </p>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="mt-8 border-t border-border pt-5">
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            This demo uses Napier's own public repository as the example. The map and impact pages
            read real stored analysis; the issue detail and past errors read the real evidence and
            outcome ledger. Nothing here is a mock — some figures are zero because no outcome has
            been recorded for that path yet, and Napier says so.
          </p>
        </div>
      </div>
    </main>
  );
}