import { describe, expect, test } from "bun:test";
import { scanRelationships } from "../src/lib/analysis/relationships";
import { analyzeRepository } from "../src/lib/analysis/engine.server";

describe("queue/topic scan", () => {
  test("literal producer and consumer verbs become queue uses; dynamic names are skipped", () => {
    const scan = scanRelationships(
      "src/worker.ts",
      [
        `queue.publish("order-created", { id: 1 });`,
        `producer.send("user-created", { name: "x" });`,
        `const q = new Queue("jobs");`,
        `consumer.subscribe("order-created", handler);`,
        `const w = new Worker("jobs", async () => {});`,
        "consumer.subscribe({ topics: [\"payment-done\", \"refund-done\"] });",
        'queue.publish(`order-${id}`, {});',
        `client.publish({ topic: "shipment-ready" });`,
      ].join("\n"),
      "ts",
    );
    const has = (topic: string, role: string) =>
      scan.queueUses.some((q) => q.topic === topic && q.role === role);
    expect(has("order-created", "produce")).toBe(true);
    expect(has("user-created", "produce")).toBe(true);
    expect(has("jobs", "produce")).toBe(true);
    expect(has("shipment-ready", "produce")).toBe(true);
    expect(has("order-created", "consume")).toBe(true);
    expect(has("jobs", "consume")).toBe(true);
    expect(has("payment-done", "consume")).toBe(true);
    expect(has("refund-done", "consume")).toBe(true);
    // dynamic template topic is not a matchable literal — never guessed
    expect(scan.queueUses.some((q) => q.topic.includes("${"))).toBe(false);
  });

  test("fetch options method is honored; bare post() keeps its verb; routes are not calls", () => {
    const scan = scanRelationships(
      "src/client.ts",
      [
        `await fetch("/api/orders", {`,
        `  method: "POST",`,
        `  body: JSON.stringify({}),`,
        `});`,
        `await fetch("/api/users");`,
        `axios.post("/api/items", {});`,
      ].join("\n"),
      "ts",
    );
    expect(scan.httpCalls).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/orders" }),
    );
    expect(scan.httpCalls).toContainEqual(
      expect.objectContaining({ method: "GET", path: "/api/users" }),
    );
    expect(scan.httpCalls).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/items" }),
    );

    const server = scanRelationships(
      "src/server.ts",
      `app.post("/api/orders", createOrder);`,
      "ts",
    );
    expect(server.routes).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/orders" }),
    );
    expect(server.httpCalls.some((c) => c.path === "/api/orders")).toBe(false);
  });

  test("engine persists httpCalls, routes and queueUses per file", async () => {
    const analysis = await analyzeRepository({
      ref: "fixture",
      paths: ["src/client.ts", "src/server.ts"],
      contents: new Map<string, string>([
        [
          "src/client.ts",
          [
            `export async function sendOrder() {`,
            `  await fetch("/api/orders", { method: "POST" });`,
            `  queue.publish("order-created", {});`,
            `}`,
          ].join("\n"),
        ],
        [
          "src/server.ts",
          [
            `export function routes(app) {`,
            `  app.post("/api/orders", createOrder);`,
            `}`,
            `consumer.subscribe("order-created", handler);`,
          ].join("\n"),
        ],
      ]),
    });
    const client = analysis.files.find((f) => f.path === "src/client.ts");
    const server = analysis.files.find((f) => f.path === "src/server.ts");
    expect(client?.httpCalls).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/orders" }),
    );
    expect(client?.queueUses).toContainEqual(
      expect.objectContaining({ topic: "order-created", role: "produce" }),
    );
    expect(server?.routes).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/orders" }),
    );
    expect(server?.queueUses).toContainEqual(
      expect.objectContaining({ topic: "order-created", role: "consume" }),
    );
  });
});
