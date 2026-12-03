/** Build the cinematic front section. */
import { readFileSync, writeFileSync } from "node:fs";
const path = "src/routes/index.tsx";
const text = readFileSync(path, "utf8");
const start = text.indexOf('      <section className="relative mx-auto max-w-6xl');
const end = text.indexOf("      </section>", start);
if (start < 0 || end < 0) {
  console.log("boundaries not found", start, end);
  process.exit(1);
}
const replacement = `      <section className="nykst-hero relative mx-auto max-w-6xl px-4 pt-16 pb-24 sm:px-6 sm:pt-24 sm:pb-32">
        <div className="nykst-glow nykst-glow-a" aria-hidden="true" />
        <div className="nykst-glow nykst-glow-b" aria-hidden="true" />
        {[
          "{ }", "∴", "∑", "v1.2", "↗", "⟶", "01", "Δ",
        ].map((mark, i) => (
          <span key={i} className="nykst-mark" style={{ "--i": i } as React.CSSProperties} aria-hidden="true">
            {mark}
          </span>
        ))}

        <div className="relative mx-auto max-w-3xl text-center">
          <p className="animate-rise text-primary font-mono text-[10px] tracking-[0.32em] uppercase">
            Nykst — Software intelligence
          </p>
          <h1
            className="animate-rise mt-7 text-4xl leading-[1.06] font-semibold tracking-tight sm:text-6xl lg:text-7xl"
            style={{ animationDelay: "80ms" }}
          >
            Know the <span className="text-gradient">consequences</span>
            <br />
            before you change anything.
          </h1>
          <p
            className="animate-rise text-muted-foreground mx-auto mt-6 max-w-xl text-sm leading-relaxed sm:text-base"
            style={{ animationDelay: "160ms" }}
          >
            One living memory of what actually happened in your code — shared by every person and
            every agent on your team.
          </p>

          <div className="animate-rise mt-9 flex flex-col items-center gap-4" style={{ animationDelay: "240ms" }}>
            {githubNotice && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                {githubNotice}
              </p>
            )}
            <div className="nykst-glass mx-auto w-full max-w-xl">
              <GithubConnectPanel
                connected={githubConnected}
                checking={checkingGithub}
                onConnect={connect}
                bare
              />
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs">
              <Link
                to="/team"
                search={{ workspaceId: undefined }}
                className="text-primary underline underline-offset-4"
              >
                Work as a team →
              </Link>
              <a href="/graph?demo=1" className="text-muted-foreground hover:text-foreground">
                Explore the demo →
              </a>
            </div>
          </div>
        </div>

        <div className="nykst-reveal relative mx-auto mt-24 max-w-4xl sm:mt-32">
          <p className="text-primary font-mono text-[10px] tracking-[0.28em] uppercase text-center">
            One system
          </p>
          <h2 className="mt-4 text-center text-2xl font-semibold tracking-tight sm:text-4xl">
            Your code, your people, your outcomes — in one place.
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            {[
              { n: "01", title: "See the map", body: "What connects to what, across every repository your team owns." },
              { n: "02", title: "Check the change", body: "The exact before and after, against the whole team's code." },
              { n: "03", title: "Learn the outcome", body: "What CI actually did — remembered for the next person." },
            ].map((step) => (
              <div key={step.n} className="nykst-glass nykst-step rounded-2xl p-5">
                <p className="text-primary font-mono text-[10px] tracking-[0.2em]">{step.n}</p>
                <h3 className="mt-3 text-sm font-semibold">{step.title}</h3>
                <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>`;
writeFileSync(path, text.slice(0, start) + replacement + text.slice(end + "      </section>".length));
console.log("cinematic front built");