import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

export const Route = createFileRoute("/about")({
  component: AboutPage,
});

const problem =
  "As enterprise software grows, its code, services, APIs, databases, and internal systems become super complex and deeply interconnected because it contains legacy code, its logic, and its architecture. A change in one component can break another system through dependencies that engineers may not even know exist. Teams often discover these consequences only after deployment, when failures disrupt business operations and engineers must spend hours or days tracing the cause across thousands of files, repositories, and tools. They also repeatedly investigate problems and rebuild solutions because previous fixes and engineering decisions are scattered across the organization. This leads to expensive outages, wasted engineering capacity, slower releases, and growing operational risk. Companies lack a reliable, continuously updated understanding of how their entire software works and how changing one part affects everything else.";

const what =
  "Nykst connects a company's codebases and maps how the different parts of its software relate to one another. It analyses the code, reconstructs the architecture, identifies dependencies, tracks how the system has changed over time, and brings together the knowledge behind previous engineering decisions. This creates a connected model of the software that engineers can explore instead of having to understand thousands of files and relationships independently.";

const change =
  "When an engineer wants to change something, Nykst can trace its dependencies and show which other parts of the system may be affected, helping identify potential problems before deployment. When something breaks, engineers can use the same model to trace the failure, understand the relationships involved, and find relevant previous solutions. They can also examine legacy code and understand not just what it does, but the history and reasoning behind how it was built.";

const cowork =
  "We are extending this same understanding into Co-Work, where multiple AI agents can use shared software context to investigate problems, coordinate tasks, and work across different parts of a company's codebase. Rather than every agent independently trying to understand the system, they can build on a common understanding of it.";

function AboutPage() {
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
            About Nykst
          </span>
          <h1 className="text-gradient mt-4 text-4xl leading-[1.1] font-semibold tracking-tight sm:text-5xl">
            We are building Nykst — an operating system for company software.
          </h1>
          <p className="text-muted-foreground mt-6 text-base leading-relaxed">{problem}</p>
        </div>

        <div className="mt-12 space-y-4">
          <section className="border-border bg-card/75 rounded-2xl border p-6 shadow-sm backdrop-blur sm:p-8">
            <span className="text-primary font-mono text-[10px]">01</span>
            <h2 className="mt-2 text-lg font-semibold">What Nykst does</h2>
            <p className="text-muted-foreground mt-3 text-sm leading-relaxed">{what}</p>
            <p className="text-muted-foreground mt-3 text-sm leading-relaxed">{change}</p>
          </section>

          <section className="border-border bg-card/75 rounded-2xl border p-6 shadow-sm backdrop-blur sm:p-8">
            <span className="text-primary font-mono text-[10px]">02</span>
            <h2 className="mt-2 text-lg font-semibold">Co-Work</h2>
            <p className="text-muted-foreground mt-3 text-sm leading-relaxed">{cowork}</p>
          </section>
        </div>
      </div>
    </main>
  );
}
