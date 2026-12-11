import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/advantages")({
  component: () => (
    <PublicInfoPage
      eyebrow="Advantages of using Napier"
      title="Understanding compounds."
      intro="One shared model of the software, available to every engineer and every agent — so understanding compounds instead of being rebuilt for each task."
      stackedSections
      sections={[
        {
          title: "A living digital model of the company's software",
          body: "Napier builds a continuously evolving model of how the company's entire software ecosystem works: its code, architecture, dependencies, services, decisions, history, and relationships. Instead of reconstructing the system every time someone starts a task, engineers and AI agents can work from an existing understanding.",
        },
        {
          title: "Predicting consequences before making changes",
          body: "Napier aims to understand not just what a piece of code does, but what depends on it and what could happen if it changes. The opportunity is to move engineering from discovering consequences after something breaks to evaluating them before a change reaches production.",
        },
        {
          title: "Organizational engineering knowledge that compounds",
          body: "Napier connects years of engineering decisions, previous implementations, incidents, failures, and successful fixes. Knowledge stops being trapped in individual engineers, old conversations, disconnected tickets, and repositories. The company gradually builds an institutional understanding of its own software.",
        },
        {
          title: "An intelligent operating environment for autonomous agents",
          body: "Multiple AI agents can operate using the same understanding of the company's software. They can investigate across repositories, divide complex engineering problems, share findings, coordinate implementation, and build on previous work. The advantage is not simply more agents; it is coordinated agents with shared system-level context.",
        },
        {
          title: "A feedback system that learns from real engineering outcomes",
          body: "Napier can connect what engineers intended to change, what the system predicted, what actually happened in production, and how the problem was resolved. Over time, this can create customer-specific intelligence that improves future investigations and change assessments.",
        },
      ]}
    />
  ),
});
