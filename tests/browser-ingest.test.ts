import { describe, expect, test } from "bun:test";
import { parseTarballStream } from "../src/lib/analysis/tarball.server";
import { wantsContent } from "../src/lib/analysis/engine.server";

const encoder = new TextEncoder();

function put(bytes: Uint8Array, value: string, offset: number) {
  bytes.set(encoder.encode(value), offset);
}

function tarEntry(name: string, content: string) {
  const header = new Uint8Array(512);
  put(header, name, 0);
  put(header, "0000644\0", 100);
  put(header, "0000000\0", 108);
  put(header, content.length.toString(8).padStart(11, "0") + "\0", 124);
  header[156] = 48; // regular file
  put(header, "ustar\0", 257);
  const body = encoder.encode(content);
  const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
  padded.set(body);
  const out = new Uint8Array(header.length + padded.length);
  out.set(header, 0);
  out.set(padded, header.length);
  return out;
}

async function gzip(bytes: Uint8Array) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe("browser archive parsing", () => {
  test("the shared tar parser applies the same filter and decodes wanted files", async () => {
    const packageJson = JSON.stringify({ scripts: { build: "vite build" } });
    const source = "export function greet() { return 'hi'; }";
    const parts = [
      tarEntry("shop-abc123/package.json", packageJson),
      tarEntry("shop-abc123/src/greet.ts", source),
      tarEntry("shop-abc123/.env", "SECRET=1"),
      new Uint8Array(1024),
    ];
    const tar = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      tar.set(part, offset);
      offset += part.length;
    }

    const zipped = await gzip(tar);
    const result = await parseTarballStream(new Blob([zipped]).stream(), wantsContent);
    expect(result.paths).toContain("package.json");
    expect(result.paths).toContain("src/greet.ts");
    expect(result.paths).toContain(".env");
    expect(result.contents.get("package.json")).toBe(packageJson);
    expect(result.contents.get("src/greet.ts")).toBe(source);
    expect(result.contents.has(".env")).toBe(false);
  });
});
