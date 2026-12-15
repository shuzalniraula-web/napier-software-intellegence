import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  redirect,
  useRouter,
  useLocation,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { MotionConfig } from "motion/react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { tryAutoReload } from "@/lib/load-error";
import { PressPhysics } from "@/components/PressPhysics";
import { ApiSettingsListener } from "@/components/graph/ApiSettings";
import { NykstDock } from "@/components/NykstDock";
import { markNavigated } from "@/lib/entrance";
import { trackOnce } from "@/lib/analytics";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
    // Stale-chunk-after-deploy and other transient load failures recover
    // silently with one reload (cooldown-guarded); real crashes still land
    // on this page with Try again / Go home.
    tryAutoReload(error);
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }) => {
    // GitHub appends ?code=&state= to the Redirect URI verbatim. A trailing
    // space in that app setting lands users on ".../callback  " — a path
    // matching no route (404 right after a successful install). For our API
    // namespace, trim trailing whitespace/encoding and redirect to the
    // clean path with the raw query (code + state) preserved byte-exact.
    const { pathname, searchStr } = location;
    if (!pathname.startsWith("/api/")) return;
    const cleaned = pathname.replace(/\s+$/, "").replace(/(%20)+$/i, "");
    if (cleaned !== pathname) {
      throw redirect({ href: `${cleaned}${searchStr}` });
    }
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Napier" },
      { name: "description", content: "System navigator for software organizations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Geist:wght@300..700&family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap",
      },
      { rel: "preconnect", href: "https://api.fontshare.com" },
      {
        rel: "stylesheet",
        href: "https://api.fontshare.com/v2/css?f[]=satoshi@300,400,500,700,900&display=swap",
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {/* Motion respects the OS "reduce motion" setting app-wide — the premium
            feel is a choice, never forced on someone who asked for stillness. */}
        <MotionConfig reducedMotion="user">{children}</MotionConfig>
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const location = useLocation();

  // The first route this page load renders is the visitor arriving. Every
  // later route is them moving around, which the entrance must never replay
  // for — see src/lib/entrance.ts.
  const firstRoute = useRef(true);
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    markNavigated();
  }, [location.pathname]);

  // Features belongs to the main dashboard and nowhere else. The graph carries
  // its own value in the page itself (a dock would cover the map), and the team
  // workspace and an individual workspace each have their own full navigation —
  // a floating Features pill there is a second, competing menu. The embedded
  // companion lives inside the floating widget, so a dock there would nest.
  const path = location.pathname;
  const showDock = path === "/";

  useEffect(() => {
    trackOnce("app-opened", "app_opened");
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <div key={location.pathname} className="animate-page-in">
        <Outlet />
      </div>
      {/* No sweep on navigation: the opening motion belongs to opening Napier,
          which the entrance animation already owns. Moving between pages just
          needs a quiet 400ms fade so the destination still arrives softly. */}
      <PressPhysics />
      {showDock && <NykstDock />}
      <ApiSettingsListener />
    </QueryClientProvider>
  );
}
