import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

export const Route = createFileRoute("/advantages")({
  component: AdvantagesPage,
});

const advantages = [
  {
    title: "A living digital model of the company's software",
    body: "Nykst builds a continuously evolving model of how the company's entire software ecosystem works: its code, architecture, dependencies, services, decisions, history, and relationships. Instead of reconstructing the system every time someone starts a task, engineers and AI agents can work from an existing understanding.",
  },
  {
    title: "Predicting consequences before making changes",
    body: "Nykst aims to understand not just what a piece of code does, but what depends on it and what could happen if it changes. The opportunity is to move engineering from discovering consequences after something breaks to evaluating them before a change reaches production.",
  },
  {
    title: "Organizational engineering knowledge that compounds",
    body: "Nykst connects years of engineering decisions, previous implementations, incidents, failures, and successful fixes. Knowledge stops being trapped in individual engineers, old conversations, disconnected tickets, and repositories. The company gradually builds an institutional understanding of its own software.",
  },
  {
    title: "An intelligent operating environment for autonomous agents",
    body: "Multiple AI agents can operate using the same understanding of the company's software. They can investigate across repositories, divide complex engineering problems, share findings, coordinate implementation, and build on previous work. The advantage is not simply more agents; it is coordinated agents with shared system-level context.",
  },
  {
    title: "A feedback system that learns from real engineering outcomes",
    body: "Nykst can connect what engineers intended to change, what the system predicted, what actually happened in production, and how the problem was resolved. Over time, this can create customer-specific intelligence that improves future investigations and change assessments.",
  },
];

function AdvantagesPage() {
  return (
    <main className="relative min-h-screen overflow-hidden px-4 py-6 sm:px-8 sm:py-10">
      <div className="pointer-events-none absolute inset-0 bg-grid opacity-30" />
      <div className="relative mx-auto max-w-4xl">
        <Link
          to="/"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm transition-colors"
        >
          <ArrowLeft className="size-4" /> Back to Nykst
        </Link>

        <div className="mt-16 max-w-3xl">
          <span className="text-primary text-xs font-mono uppercase tracking-[0.28em]">
            Advantages of using Nykst
          </span>
          <h1 className="text-gradient mt-4 text-4xl font-semibold tracking-tight sm:text-6xl">
            Understanding compounds.
          </h1>
          <p className="text-muted-foreground mt-6 max-w-2xl text-base leading-relaxed">
            Nykst makes the invisible context around software available at the exact moment a team
            needs it.
          </p>
        </div>

        <div className="mt-12 space-y-4">
          {advantages.map((advantage, index) => (
            <article
              key={advantage.title}
              className="border-border bg-card/75 rounded-2xl border p-6 shadow-sm backdrop-blur sm:p-8"
            >
              <span className="text-primary font-mono text-[10px]">
                {String(index + 1).padStart(2, "0")}
              </span>
              <h2 className="mt-2 text-lg font-semibold">{advantage.title}</h2>
              <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{advantage.body}</p>
            </article>
          ))}
        </div>
      </div>
    </main>
  );
}
