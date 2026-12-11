import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown } from "lucide-react";

const VALUE_SECTIONS = [
  {
    heading: "Understanding — Make complex software understandable",
    problem: [
      "As companies grow, their software becomes increasingly complex. Code is spread across repositories, services, APIs, databases, configurations, and legacy systems. Engineers often don't have a complete understanding of how everything connects.",
    ],
    howLabel: "How Napier creates value:",
    how: [
      "Napier builds an evolving model of a company's software. It connects code, architecture, dependencies, and available engineering history to help engineers understand how the system is structured, how its components interact, and where particular functionality lives.",
      "An engineer can investigate a codebase, trace a dependency, understand a legacy component, or explore how one service connects to another without manually reconstructing the entire picture.",
    ],
    companyGetsLabel: "What the company gets:",
    gets: [
      "Less time spent trying to understand unfamiliar code.",
      "Faster onboarding for engineers.",
      "Better visibility into complex and legacy systems.",
      "Less dependence on individual engineers who hold critical knowledge.",
    ],
    value: "The company gains a clearer understanding of the software it owns and operates.",
  },
  {
    heading: "Time Efficiency — Reduce time wasted on engineering work",
    problem: [
      "Engineers spend a significant amount of time searching through repositories, reading unfamiliar code, tracing dependencies, switching between tools, and asking colleagues for context before they can actually solve a problem.",
    ],
    howLabel: "How Napier creates value:",
    how: [
      "Napier brings relevant software context together. Instead of starting every investigation from scratch, engineers can use its understanding of the codebase, architecture, dependencies, and history to find relevant information faster.",
      "Co-Work aims to extend this by coordinating AI agents that can investigate different parts of an engineering task in parallel.",
    ],
    companyGetsLabel: "What the company gets:",
    gets: [
      "Faster codebase exploration.",
      "Less repetitive investigation.",
      "Less time switching between disconnected tools.",
      "More engineering time available for building and improving products.",
    ],
    value:
      "Engineers spend less time finding context and more time doing meaningful engineering work",
  },
  {
    heading: "Risk Reduction — Understand the consequences before making changes",
    problem: [
      "A change in one part of a software system can affect another part through dependencies that are not immediately obvious. These effects may only become visible after deployment, when something breaks.",
    ],
    howLabel: "How Napier creates value:",
    how: [
      "Napier aims to analyze the relationships between software components and identify which parts could be affected by a proposed change.",
      "Before a change is merged or deployed, engineers can use that information to investigate potential impact, identify affected components, and make more informed decisions.",
      "Over time, connecting predicted impact with actual production outcomes could help improve the reliability of these assessments.",
    ],
    companyGetsLabel: "What the company gets",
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
    heading: "Problem Resolution — Find and solve problems faster",
    problem: [
      "When production systems fail, engineers often have to investigate multiple repositories, logs, services, dependencies, previous changes, and conversations to understand what happened.",
      "The information needed to solve the problem is scattered.",
    ],
    howLabel: "How Napier creates value:",
    how: [
      "Napier aims to connect software structure with engineering history and, as production integrations mature, operational signals.",
      "This can help engineers trace a failure through connected components, identify relevant code, examine previous changes, and find historical incidents or solutions.",
      "Co-Work can extend the process by assigning different investigation tasks to multiple AI agents and bringing their findings together.",
    ],
    companyGetsLabel: "What the company gets:",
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
    heading: "Engineering Productivity — Increase what engineering teams can accomplish",
    problem: [
      "Engineering teams have limited time and capacity. As software grows, coordination becomes harder. Engineers must understand more systems, manage more dependencies, and coordinate increasingly complex work.",
      "AI coding tools can generate code, but generating code is not the same as understanding the entire system or coordinating work across it.",
    ],
    howLabel: "How Napier creates value:",
    how: [
      "Napier combines its understanding of the software with Co-Work, an environment designed to let multiple AI agents investigate, plan, and execute engineering tasks using shared software context.",
      "Rather than treating every agent as an isolated assistant, Napier aims to coordinate their work around the same understanding of the company's software.",
    ],
    companyGetsLabel: "What the company gets:",
    gets: [
      "Better coordination between engineers and AI agents.",
      "More effective execution of complex engineering tasks.",
      "Less duplicated investigation.",
      "Greater engineering capacity without relying only on increasing headcount.",
    ],
    value: "Companies can increase the effective capacity of their engineering teams.",
  },
  {
    heading: "Business Value — Improve the economics of building and operating software",
    context:
      "This is the most important category for the buyer, particularly the CTO, VP of Engineering, or business owner.",
    problem: [
      "Software complexity creates business costs. Engineering time is expensive. Production failures can disrupt customers. Delayed releases affect product development. Hiring more engineers does not automatically solve the underlying complexity.",
    ],
    howLabel: "How Napier creates value:",
    how: [
      "By improving software understanding, reducing investigation time, helping identify risks, improving problem resolution, and increasing engineering productivity, Napier aims to improve the economics of software development and operations.",
    ],
    companyGetsLabel: "What the company gets:",
    gets: [
      "Lower engineering costs associated with wasted time.",
      "Reduced costs from avoidable failures and incidents.",
      "More productive use of existing engineering resources.",
      "Faster delivery of software improvements.",
      "Better ability to manage growing software complexity.",
    ],
    value: "Companies can get more output and reliability from their engineering investment.",
  },
] as const;

export const Route = createFileRoute("/value")({ component: ValuePage });

function ValuePage() {
  return (
    <main className="nykst-surface relative min-h-screen overflow-hidden px-4 py-6 sm:px-8 sm:py-10">
      <div className="pointer-events-none absolute inset-0 bg-grid opacity-30" />
      <div className="relative mx-auto max-w-4xl">
        <Link
          to="/"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm transition-colors"
        >
          <ArrowLeft className="size-4" /> Back to Napier
        </Link>

        <header className="mt-16 max-w-3xl">
          <span className="text-primary text-xs font-mono uppercase tracking-normal">Value</span>
          <h1 className="text-gradient mt-4 text-4xl font-semibold tracking-tight sm:text-6xl">
            Value that Napier gives
          </h1>
        </header>

        <div className="mt-10 space-y-3">
          {VALUE_SECTIONS.map((section, index) => (
            <details
              key={section.heading}
              style={{ animationDelay: `${Math.min(index * 50, 250)}ms` }}
              className="animate-rise group rounded-2xl border border-border bg-card/75 shadow-sm backdrop-blur transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-lg"
            >
              <summary className="flex cursor-pointer list-none items-center gap-4 rounded-2xl p-4 text-left transition-colors hover:bg-card sm:p-5 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1 text-sm font-semibold sm:text-base">
                  {section.heading}
                </span>
                <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>

              <div className="space-y-4 border-t border-border px-4 py-5 text-sm leading-relaxed sm:px-5">
                {"context" in section && <p className="text-muted-foreground">{section.context}</p>}

                <div>
                  <p className="font-semibold">The problem:</p>
                  {section.problem.map((paragraph) => (
                    <p key={paragraph} className="mt-1.5 text-muted-foreground">
                      {paragraph}
                    </p>
                  ))}
                </div>

                <div>
                  <p className="font-semibold">{section.howLabel}</p>
                  {section.how.map((paragraph) => (
                    <p key={paragraph} className="mt-1.5 text-muted-foreground">
                      {paragraph}
                    </p>
                  ))}
                </div>

                <div>
                  <p className="font-semibold">{section.companyGetsLabel}</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground">
                    {section.gets.map((benefit) => (
                      <li key={benefit}>{benefit}</li>
                    ))}
                  </ul>
                </div>

                <p className="text-muted-foreground">
                  <span className="font-semibold text-foreground">The value:</span> {section.value}
                </p>
              </div>
            </details>
          ))}
        </div>
      </div>
    </main>
  );
}
