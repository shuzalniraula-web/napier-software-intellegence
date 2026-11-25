/**
 * Pure validation-profile builder shared by the Worker and the browser.
 * Same inputs and output as the original server-only helper.
 */
export function buildValidationProfileFromInventory(
  paths: Iterable<string>,
  packageJsonText: string | null,
) {
  const inventory = new Set(paths);
  const packageJson = packageJsonText;
  let packageScripts: Record<string, string> = {};
  let keyLibraries: string[] = [];
  let packageManager: "npm" | "pnpm" | "yarn" | "bun" | null = null;
  if (packageJson) {
    try {
      const parsed = JSON.parse(packageJson) as {
        scripts?: Record<string, string>;
        packageManager?: string;
      };
      packageScripts = parsed.scripts ?? {};
      const packageRecord = parsed as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      keyLibraries = [
        ...Object.keys(packageRecord.dependencies ?? {}),
        ...Object.keys(packageRecord.devDependencies ?? {}),
      ].slice(0, 40);
      packageManager = parsed.packageManager?.startsWith("pnpm")
        ? "pnpm"
        : parsed.packageManager?.startsWith("yarn")
          ? "yarn"
          : parsed.packageManager?.startsWith("bun")
            ? "bun"
            : "npm";
    } catch {
      // Keep the profile conservative when package.json is malformed.
    }
  }
  if (!packageManager)
    packageManager = inventory.has("pnpm-lock.yaml")
      ? "pnpm"
      : inventory.has("yarn.lock")
        ? "yarn"
        : inventory.has("bun.lockb")
          ? "bun"
          : inventory.has("package.json")
            ? "npm"
            : null;
  const run = (script: string) =>
    packageManager === "pnpm"
      ? `pnpm ${script}`
      : packageManager === "yarn"
        ? `yarn ${script}`
        : packageManager === "bun"
          ? `bun ${script}`
          : `npm run ${script}`;
  return {
    generated_at: new Date().toISOString(),
    package_manager: packageManager,
    install_command: packageManager ? `${packageManager} install --frozen-lockfile` : null,
    commands: [
      ...(packageScripts["typecheck"] ? [run("typecheck")] : []),
      ...(packageScripts["lint"] ? [run("lint")] : []),
      ...(packageScripts["test"] ? [run("test")] : []),
      ...(packageScripts["build"] ? [run("build")] : []),
    ],
    source: packageJson ? "package.json" : "repository file inventory",
    can_execute: Boolean(
      packageManager &&
        (packageScripts["test"] ||
          packageScripts["build"] ||
          packageScripts["typecheck"] ||
          packageScripts["lint"]),
    ),
    key_libraries: keyLibraries,
  };
}
