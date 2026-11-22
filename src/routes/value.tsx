import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/value")({
  component: () => <PublicInfoPage eyebrow="Value that Nykst gives" title="Make every engineering decision more explainable." intro="The value is not another dashboard. It is the confidence to understand consequences, preserve learning, and move through a complex system with less guesswork." sections={[{ title: "Confidence before change", body: "See connected components, callers, dependents, history, and evidence before editing." }, { title: "Compounding knowledge", body: "Each verified change and historical outcome adds context the organization can reuse." }, { title: "Clearer collaboration", body: "Teams can discuss the same system picture rather than debating from separate mental models." }, { title: "A stronger operating system", body: "Engineering reality becomes easier to inspect, teach, and improve across the company." }]} />,
});
