import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/about")({
  component: () => (
    <PublicInfoPage
      eyebrow="About Nykst"
      title="Nykst is an operating system for companies."
      intro="Nykst connects a company’s code, services, and team knowledge to make complex software and hidden dependencies easier to understand, show what a change may affect, help teams trace problems and find earlier fixes, and give people and Co-Work agents one shared understanding of how the system works."
      sections={[]}
    />
  ),
});
