# Kerno website

A new, isolated product website for **Kerno**: Linux-native kernel-to-inference observability, containment, and self-tuning infrastructure for autonomous AI agents and vLLM workloads.

## Stack

- Rust (standard library only)
- HTML and CSS
- No JavaScript, TypeScript, React, Node.js, package manager, web framework, or external runtime dependency

The Rust server embeds the site at compile time and serves it over HTTP. It includes GET/HEAD support, security headers, a health endpoint, and tests.

## Run

```sh
cargo run --release
```

Open <http://127.0.0.1:8080>.

To use another port:

```sh
PORT=3000 cargo run --release
```

On PowerShell:

```powershell
$env:PORT = "3000"; cargo run --release
```

## Verify

```sh
cargo fmt --check
cargo test
cargo clippy -- -D warnings
cargo build --release
```

## Project layout

```text
kerno/
├── Cargo.toml
├── Makefile
├── src/
│   ├── main.rs       # Process entry point and port configuration
│   ├── server.rs     # Small std-only HTTP server and route tests
│   └── site.rs       # Embedded assets and content tests
└── web/
    ├── favicon.svg
    ├── index.html    # Product story and accessible semantic content
    └── styles.css    # Responsive, motion-aware visual system
```

This directory is independent of the pre-existing application in the parent repository.
