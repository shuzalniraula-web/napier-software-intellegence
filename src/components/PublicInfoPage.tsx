import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

export function PublicInfoPage({
  eyebrow,
  title,
  intro,
  sections,
  stackedSections = false,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  sections: Array<{ title: string; body: string }>;
  stackedSections?: boolean;
}) {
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
          <span className="text-primary text-xs font-mono tracking-[0.28em]">
            {eyebrow}
          </span>
          <h1 className="text-gradient mt-4 text-4xl font-semibold tracking-tight sm:text-6xl">
            {title}
          </h1>
          {intro && (
            <p className="text-muted-foreground mt-6 max-w-2xl text-base leading-relaxed">
              {intro}
            </p>
          )}
        </div>
        {sections.length > 0 && (
          <div className={`mt-14 grid gap-4 ${stackedSections ? "" : "sm:grid-cols-2"}`}>
            {sections.map((section, index) => (
              <article
                key={section.title}
                style={{ animationDelay: `${Math.min(index * 60, 300)}ms` }}
                className="animate-rise border-border bg-card/75 rounded-2xl border p-6 shadow-sm backdrop-blur transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-xl"
              >
                <span className="text-primary font-mono text-[10px]">0{index + 1}</span>
                <h2 className="mt-3 text-lg font-semibold">{section.title}</h2>
                <p className="text-muted-foreground mt-2 whitespace-pre-line text-sm leading-relaxed">
                  {section.body}
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
