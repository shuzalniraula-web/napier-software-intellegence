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

  test("GraphQL operations: root fields from gql templates, aliases and fragment spreads; dynamic documents skipped", () => {
    const scan = scanRelationships(
      "src/client.ts",
      [
        "const q = gql`query GetUser($id: ID!) { me: user(id: $id) { id posts { title } } ...UserBits }`;",
        "const f = gql`fragment UserBits on Query { settings { theme } }`;",
        "const m = gql`mutation Login { login(input: {}) { token } }`;",
        "const dyn = gql`query Dyn { user(id: ${userId}) { id } }`;",
        "const shorthand = gql`{ product { sku } }`;",
      ].join("\n"),
      "ts",
    );
    const op = (name: string) => scan.graphqlOperations.find((o) => o.name === name);
    expect(op("GetUser")?.operation).toBe("query");
    // alias resolves to the real field; root spread expands the fragment;
    // nested selections (posts, title) are not root fields
    expect(op("GetUser")?.fields).toEqual(["user", "settings"]);
    expect(op("Login")?.fields).toEqual(["login"]);
    expect(scan.graphqlOperations.some((o) => o.name === "Dyn")).toBe(false);
    expect(scan.graphqlOperations).toContainEqual(
      expect.objectContaining({ operation: "query", fields: ["product"] }),
    );
  });

  test("GraphQL server fields: SDL root types (custom roots included) and resolver maps", () => {
    const sdl = scanRelationships(
      "schema.graphql",
      [
        "type Query { user(id: ID!): User  getUser: User }",
        "type Mutation { login(input: LoginInput!): Auth }",
        "type User { id: ID!  posts: [Post!]! }",
      ].join("\n"),
      "other",
    );
    expect(sdl.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "Query", field: "user" }),
    );
    expect(sdl.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "mutation", typeName: "Mutation", field: "login" }),
    );
    // nested object-type fields are not root contracts
    expect(sdl.graphqlFields.some((f) => f.field === "posts")).toBe(false);

    const custom = scanRelationships(
      "src/schema.ts",
      [
        "const typeDefs = gql`",
        "  schema { query: RootQuery }",
        "  type RootQuery {Now: String}",
        "`;",
      ].join("\n"),
      "ts",
    );
    expect(custom.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "RootQuery", field: "Now" }),
    );

    const resolvers = scanRelationships(
      "src/resolvers.ts",
      [
        "export const resolvers = {",
        "  Query: {",
        "    user: getUser,",
        "    login: async () => { return { token: 'x' }; },",
        "    'quotedField': () => null,",
        "  },",
        "  Mutation: { updateProfile(parent, args) { return save(args); } },",
        "};",
      ].join("\n"),
      "ts",
    );
    expect(resolvers.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", field: "user", handler: "getUser" }),
    );
    expect(resolvers.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", field: "quotedField" }),
    );
    expect(resolvers.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "mutation", field: "updateProfile", handler: "updateProfile" }),
    );
    // function-body locals/params are never mistaken for fields
    expect(resolvers.graphqlFields.some((f) => f.field === "token" || f.field === "args" || f.field === "parent")).toBe(false);

    const doc = scanRelationships(
      "src/queries.graphql",
      "query GetProduct { product { sku } }",
      "other",
    );
    expect(doc.graphqlOperations).toContainEqual(
      expect.objectContaining({ operation: "query", name: "GetProduct", fields: ["product"] }),
    );
  });

  test("engine persists GraphQL facts per file and links client symbol to the resolver handler", async () => {
    const analysis = await analyzeRepository({
      ref: "fixture",
      paths: ["src/client.ts", "src/server.ts", "src/schema.graphql"],
      contents: new Map<string, string>([
        [
          "src/client.ts",
          [
            "export async function loadUser() {",
            "  return client.query(gql`query GetUser { user { id } }`);",
            "}",
          ].join("\n"),
        ],
        [
          "src/server.ts",
          [
            "export function getUser() { return null; }",
            "export const resolvers = { Query: { user: getUser } };",
          ].join("\n"),
        ],
        ["src/schema.graphql", "type Query { user(id: ID!): User }"],
      ]),
    });
    const client = analysis.files.find((f) => f.path === "src/client.ts");
    const server = analysis.files.find((f) => f.path === "src/server.ts");
    const schema = analysis.files.find((f) => f.path === "src/schema.graphql");
    expect(client?.graphqlOperations).toContainEqual(
      expect.objectContaining({ operation: "query", name: "GetUser", fields: ["user"] }),
    );
    expect(server?.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", field: "user", handler: "getUser" }),
    );
    expect(schema?.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "Query", field: "user" }),
    );
    expect(
      analysis.symbolRelations.some(
        (r) => r.kind === "graphql" && r.from.includes("loadUser") && r.to.includes("getUser"),
      ),
    ).toBe(true);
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
