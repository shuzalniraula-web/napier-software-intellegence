import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/lessons")({
  component: () => <PublicInfoPage eyebrow="Lessons" title="Systems teach the teams that listen." intro="Napier turns software history into practical lessons: what changed, what held, what failed, and what the organization should inspect next time." sections={[{ title: "History is part of architecture", body: "A system is not only its current files. It is also the decisions and incidents that shaped them." }, { title: "Evidence beats confidence", body: "The strongest explanation is the one that can point to a file, commit, pull request, or observed outcome." }, { title: "Unknowns should stay visible", body: "A trustworthy system names its blind spots instead of hiding uncertainty behind polished language." }, { title: "Learning should remain attached", body: "When context is connected to the code it explains, the next decision starts further ahead." }]} />,
});
