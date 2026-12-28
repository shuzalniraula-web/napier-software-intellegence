// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Repository mapping parses source in the browser. Serve the same TypeScript
// compiler the Worker uses as a plain UMD script, so the Worker does zero parsing.
const vendorDir = new URL("./public/vendor/", import.meta.url);
mkdirSync(vendorDir, { recursive: true });
copyFileSync(
  new URL("./node_modules/typescript/lib/typescript.js", import.meta.url),
  new URL("./public/vendor/typescript.js", import.meta.url),
);

// 24/7 watchdog: register src/plugins/watchdog.ts as a Nitro runtime
// plugin (main bundle, runs on cold isolates too) via a vite plugin
// carrying a `.nitro` module — the supported channel in this build
// setup (plugin directory scanning is disabled: scanDirs is empty).
// The module only appends the plugin path; the plugin itself hooks
// "cloudflare:scheduled" and runs lib/monitoring.server.ts per tick.
const watchdogPlugin = {
  name: "napier-watchdog",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  nitro: (nitro: any) => {
    const pluginPath = fileURLToPath(new URL("./src/plugins/watchdog.ts", import.meta.url)).replace(/\\/g, "/");
    nitro.options.plugins = [...new Set([...(nitro.options.plugins ?? []), pluginPath])];
  },
};

export default defineConfig({
  plugins: [watchdogPlugin],
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
