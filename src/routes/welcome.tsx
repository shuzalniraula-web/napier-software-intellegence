import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, CheckCircle2 } from "lucide-react";

export const Route = createFileRoute("/welcome")({
  component: WelcomePage,
});

function WelcomePage() {
  return (
    <main
      className="membership-theme relative flex min-h-screen items-center justify-center px-4 py-16"
      style={{
        color: "#0d0d0f",
        background: "linear-gradient(#ffffff, #e0f2fe 40%, #e0f2fe 70%, #ffffff)",
      }}
    >
      <style>{`.membership-theme :focus-visible{outline:2px solid #2b7bb9;outline-offset:2px}`}</style>
      <div className="w-full max-w-md rounded-[20px] border border-[#7a9bb5]/35 bg-[rgba(255,255,255,0.85)] p-8 text-center shadow-[0_12px_40px_-22px_rgba(13,13,15,0.22)]">
        <CheckCircle2 className="mx-auto size-10 text-[#0d0d0f]" aria-hidden="true" />
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-[#0d0d0f]">
          Welcome to Napier
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#4b5563]">
          Your plan is active and your 7-day free trial has started. Connect a
          repository to see your first graph.
        </p>
        <Link
          to="/graph"
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#0d0d0f] px-6 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90"
        >
          Open your graph <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </main>
  );
}
