import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/about")({
  component: () => (
    <PublicInfoPage
      eyebrow="About Napier"
      title="True clarity begins where imitation ends."
      intro="Napier is an operating system for companies. It keeps one living model of your software — the code, the connections, the decisions, the outcomes — so a team can move quickly without ever losing sight of the whole."
      stackedSections
      sections={[
        {
          title: "The problem",
          body: "As enterprise software grows, its code, services, APIs, databases, and internal systems become super complex deeply interconnected because it contains legacy code and its logic and its architecture. A change in one component can break another system through dependencies that engineers may not even know exist. Teams often discover these consequences only after deployment, when failures disrupt business operations and engineers must spend hours or days tracing the cause across thousands of files, repositories, and tools. They also repeatedly investigate problems and rebuild solutions because previous fixes and engineering decisions are scattered across the organization. This leads to expensive outages, wasted engineering capacity, slower releases, and growing operational risk. Companies lack a reliable, continuously updated understanding of how their entire software works and how changing one part affects everything else.",
        },
        {
          title: "The solution",
          body: "Napier connects a company's codebases and maps how the different parts of its software relate to one another. It analyses the code, reconstructs the architecture, identifies dependencies, tracks how the system has changed over time, and brings together the knowledge behind previous engineering decisions. This creates a connected model of the software that engineers can explore instead of having to understand thousands of files and relationships independently.\n\nWhen an engineer wants to change something, Napier can trace its dependencies and show which other parts of the system may be affected, helping identify potential problems before deployment. When something breaks, engineers can use the same model to trace the failure, understand the relationships involved, and find relevant previous solutions. They can also examine legacy code and understand not just what it does, but the history and reasoning behind how it was built.\n\nWe are extending this same understanding into Co-Work, where multiple AI agents can use shared software context to investigate problems, coordinate tasks, and work across different parts of a company's codebase. Rather than every agent independently trying to understand the system, they can build on a common understanding of it.",
        },
      ]}
    />
  ),
});
