import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/advantages")({
  component: () => <PublicInfoPage eyebrow="Advantages of using Nykst" title="Understanding compounds." intro="Nykst makes the invisible context around software available at the exact moment a team needs it." sections={[{ title: "Less rediscovery", body: "Past fixes, decisions, and architecture remain connected, so engineers spend less time rebuilding understanding." }, { title: "Safer changes", body: "Dependency direction and blast radius become reviewable before a change reaches users." }, { title: "Faster onboarding", body: "New teammates can explore the real system and its history instead of relying on scattered explanations." }, { title: "Better AI decisions", body: "AI assistance can work from company-aware context rather than generic code completion alone." }]} />,
});
