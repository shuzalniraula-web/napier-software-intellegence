import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/value")({
  component: ValuePage,
});

type ValueSection = {
  title: string;
  summary: string;
  problem: string;
  how: string[];
  gets: string[];
  value: string;
};

const values: ValueSection[] = [
  {
    title: "Understanding",
    summary: "Make complex software understandable",
    problem:
      "As companies grow, their software becomes increasingly complex. Code is spread across repositories, services, APIs, databases, configurations, and legacy systems. Engineers often don't have a complete understanding of how everything connects.",
    how: [
      "Nykst builds an evolving model of a company's software. It connects code, architecture, dependencies, and available engineering history to help engineers understand how the system is structured, how its components interact, and where particular functionality lives.",
      "An engineer can investigate a codebase, trace a dependency, understand a legacy component, or explore how one service connects to another without manually reconstructing the entire picture.",
    ],
    gets: [
      "Less time spent trying to understand unfamiliar code.",
      "Faster onboarding for engineers.",
      "Better visibility into complex and legacy systems.",
      "Less dependence on individual engineers who hold critical knowledge.",
    ],
    value: "The company gains a clearer understanding of the software it owns and operates.",
  },
  {
    title: "Time Efficiency",
    summary: "Reduce time wasted on engineering work",
    problem:
      "Engineers spend a significant amount of time searching through repositories, reading unfamiliar code, tracing dependencies, switching between tools, and asking colleagues for context before they can actually solve a problem.",
    how: [
      "Nykst brings relevant software context together. Instead of starting every investigation from scratch, engineers can use its understanding of the codebase, architecture, dependencies, and history to find relevant information faster.",
      "Co-Work aims to extend this by coordinating AI agents that can investigate different parts of an engineering task in parallel.",
    ],
    gets: [
      "Faster codebase exploration.",
      "Less repetitive investigation.",
      "Less time switching between disconnected tools.",
      "More engineering time available for building and improving products.",
    ],
    value:
      "Engineers spend less time finding context and more time doing meaningful engineering work.",
  },
  {
    title: "Risk Reduction",
    summary: "Understand the consequences before making changes",
    problem:
      "A change in one part of a software system can affect another part through dependencies that are not immediately obvious. These effects may only become visible after deployment, when something breaks.",
    how: [
      "Nykst aims to analyze the relationships between software components and identify which parts could be affected by a proposed change.",
      "Before a change is merged or deployed, engineers can use that information to investigate potential impact, identify affected components, and make more informed decisions.",
      "Over time, connecting predicted impact with actual production outcomes could help improve the reliability of these assessments.",
    ],
    gets: [
      "Better visibility into change impact.",
      "Earlier identification of potential problems.",
      "More informed code reviews and deployment decisions.",
      "Fewer avoidable regressions, if the analysis proves accurate.",
    ],
    value:
      "Companies can make software changes with greater confidence and reduce the risk of unexpected consequences.",
  },
  {
    title: "Problem Resolution",
    summary: "Find and solve problems faster",
    problem:
      "When production systems fail, engineers often have to investigate multiple repositories, logs, services, dependencies, previous changes, and conversations to understand what happened. The information needed to solve the problem is scattered.",
    how: [
      "Nykst aims to connect software structure with engineering history and, as production integrations mature, operational signals.",
      "This can help engineers trace a failure through connected components, identify relevant code, examine previous changes, and find historical incidents or solutions.",
      "Co-Work can extend the process by assigning different investigation tasks to multiple AI agents and bringing their findings together.",
    ],
    gets: [
      "Faster incident investigation.",
      "Better visibility into failure paths.",
      "Less repeated troubleshooting.",
      "More consistent access to previous engineering knowledge.",
    ],
    value:
      "Companies can reduce the time and effort required to understand and resolve software problems.",
  },
  {
    title: "Engineering Productivity",
    summary: "Increase what engineering teams can accomplish",
    problem:
      "Engineering teams have limited time and capacity. As software grows, coordination becomes harder. Engineers must understand more systems, manage more dependencies, and coordinate increasingly complex work. AI coding tools can generate code, but generating code is not the same as understanding the entire system or coordinating work across it.",
    how: [
      "Nykst combines its understanding of the software with Co-Work, an environment designed to let multiple AI agents investigate, plan, and execute engineering tasks using shared software context.",
      "Rather than treating every agent as an isolated assistant, Nykst aims to coordinate their work around the same understanding of the company's software.",
    ],
    gets: [
      "Better coordination between engineers and AI agents.",
      "More effective execution of complex engineering tasks.",
      "Less duplicated investigation.",
      "Greater engineering capacity without relying only on increasing headcount.",
    ],
    value: "Companies can increase the effective capacity of their engineering teams.",
  },
  {
    title: "Business Value",
    summary: "Improve the economics of building and operating software",
    problem:
      "Software complexity creates business costs. Engineering time is expensive. Production failures can disrupt customers. Delayed releases affect product development. Hiring more engineers does not automatically solve the underlying complexity.",
    how: [
      "By improving software understanding, reducing investigation time, helping identify risks, improving problem resolution, and increasing engineering productivity, Nykst aims to improve the economics of software development and operations.",
    ],
    gets: [
      "Lower engineering costs associated with wasted time.",
      "Reduced costs from avoidable failures and incidents.",
      "More productive use of existing engineering resources.",
      "Faster delivery of software improvements.",
      "Better ability to manage growing software complexity.",
    ],
    value: "Companies can get more output and reliability from their engineering investment.",
  },
];

function ValuePage() {
  const [open, setOpen] = useState<number | null>(0);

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
            Value that Nykst gives
          </span>
          <h1 className="text-gradient mt-4 text-4xl font-semibold tracking-tight sm:text-6xl">
            What becomes easier, safer, and more explainable.
          </h1>
          <p className="text-muted-foreground mt-6 max-w-2xl text-base leading-relaxed">
            The value is not another dashboard. It is the confidence to understand consequences,
            preserve learning, and move through a complex system with less guesswork. Open a value
            to see the problem it addresses and what the company gets.
          </p>
        </div>

        <div className="mt-12 space-y-3">
          {values.map((value, index) => {
            const isOpen = open === index;
            return (
              <section
                key={value.title}
                className="border-border bg-card/75 overflow-hidden rounded-2xl border shadow-sm backdrop-blur"
              >
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : index)}
                  aria-expanded={isOpen}
                  className="group hover:bg-surface-2/40 flex w-full items-start gap-4 p-5 text-left transition-colors sm:p-6"
                >
                  <span className="text-primary mt-1 font-mono text-[10px]">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold">{value.title}</span>
                    <span className="text-muted-foreground mt-1 block text-sm leading-relaxed">
                      {value.summary}
                    </span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "text-muted-foreground mt-1 size-4 shrink-0 transition-transform duration-200",
                      isOpen && "rotate-180",
                    )}
                  />
                </button>

                {isOpen && (
                  <div className="animate-rise border-border/70 border-t px-5 pt-5 pb-6 sm:px-6">
                    <div className="space-y-5 text-sm leading-relaxed">
                      <div>
                        <h3 className="text-foreground font-mono text-[10px] uppercase tracking-[0.18em]">
                          The problem
                        </h3>
                        <p className="text-muted-foreground mt-2">{value.problem}</p>
                      </div>

                      <div>
                        <h3 className="text-foreground font-mono text-[10px] uppercase tracking-[0.18em]">
                          How Nykst creates value
                        </h3>
                        <div className="mt-2 space-y-2">
                          {value.how.map((paragraph) => (
                            <p key={paragraph} className="text-muted-foreground">
                              {paragraph}
                            </p>
                          ))}
                        </div>
                      </div>

                      <div>
                        <h3 className="text-foreground font-mono text-[10px] uppercase tracking-[0.18em]">
                          What the company gets
                        </h3>
                        <ul className="text-muted-foreground mt-2 space-y-1.5">
                          {value.gets.map((item) => (
                            <li key={item} className="flex gap-2.5">
                              <span className="bg-primary/70 mt-2 size-1 shrink-0 rounded-full" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="border-primary/25 bg-primary/5 rounded-xl border p-4">
                        <h3 className="text-primary font-mono text-[10px] uppercase tracking-[0.18em]">
                          The value
                        </h3>
                        <p className="text-foreground mt-2 font-medium">{value.value}</p>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}
