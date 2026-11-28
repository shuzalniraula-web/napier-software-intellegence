import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const root = process.cwd();
const cargo = process.env["CARGO"] ?? join(homedir(), ".cargo", "bin", "cargo.exe");
if (!existsSync(cargo)) {
  console.warn("Rust toolchain not found — keeping the TypeScript engine as fallback.");
  process.exit(0);
}

const built = spawnSync(
  cargo,
  [
    "build",
    "--manifest-path",
    join(root, "rust-engine", "Cargo.toml"),
    "--target",
    "wasm32-unknown-unknown",
    "--release",
  ],
  { stdio: "inherit" },
);
if (built.status !== 0) {
  console.warn("Rust WASM build failed — keeping the TypeScript engine as fallback.");
  process.exit(0);
}

const source = join(root, "rust-engine", "target", "wasm32-unknown-unknown", "release", "nykst_engine.wasm");
const destinationDir = join(root, "public");
const destination = join(destinationDir, "engine.wasm");
mkdirSync(destinationDir, { recursive: true });
copyFileSync(source, destination);
console.log(`Built Rust WASM engine → ${destination}`);
