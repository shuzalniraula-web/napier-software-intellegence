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
    // inline nested selections are recorded as dotted paths for schema walks
    expect(op("GetUser")?.selections).toEqual(["user", "user.id", "user.posts", "user.posts.title"]);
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
    // nested object-type fields are recorded with their Type.field path and
    // return type, but carry no root operation
    expect(sdl.graphqlFields).toContainEqual(
      expect.objectContaining({ typeName: "User", field: "posts", path: "User.posts", returnType: "Post" }),
    );
    expect(sdl.graphqlFields.find((f) => f.field === "posts")?.operation).toBeUndefined();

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

  test("GraphQL resolver shapes beyond maps: decorators, Ariadne, nested-type maps; generic templates; gate keeps plain objects out", () => {
    const decorated = scanRelationships(
      "src/user.resolver.ts",
      [
        "@Resolver()",
        "class UserResolver {",
        '  @Query("user") getUser() { return null; }',
        "  @Mutation() login() { return null; }",
        "}",
      ].join("\n"),
      "ts",
    );
    expect(decorated.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "Query", field: "user", path: "Query.user", handler: "getUser" }),
    );
    expect(decorated.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "mutation", field: "login", handler: "login" }),
    );

    const ariadne = scanRelationships(
      "app/schema.py",
      ['@query.field("settings")', "def resolve_settings(*_):", "    return {}"].join("\n"),
      "python",
    );
    expect(ariadne.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "Query", field: "settings", path: "Query.settings" }),
    );

    const nestedMap = scanRelationships(
      "src/resolvers.ts",
      "export const resolvers = { Query: { user: getUser }, User: { posts: getPosts } };",
      "ts",
    );
    expect(nestedMap.graphqlFields).toContainEqual(
      expect.objectContaining({ typeName: "User", field: "posts", path: "User.posts", handler: "getPosts" }),
    );
    expect(nestedMap.graphqlFields.find((f) => f.field === "posts")?.operation).toBeUndefined();

    // a PascalCase-keyed plain object in a file with no resolver context is
    // not Apollo-shaped evidence — the gate keeps it out
    const plain = scanRelationships("src/config.ts", "export const config = { Query: { user: 1 } };", "ts");
    expect(plain.graphqlFields).toEqual([]);

    // untagged templates (graphql-request style) are operations too
    const generic = scanRelationships(
      "src/api.ts",
      "const r = await request(url, `query FetchProduct { product { sku } }`);",
      "ts",
    );
    expect(generic.graphqlOperations).toContainEqual(
      expect.objectContaining({ operation: "query", name: "FetchProduct", fields: ["product"], selections: ["product", "product.sku"] }),
    );
  });

  test("engine walks nested selections to nested resolver handlers", async () => {
    const analysis = await analyzeRepository({
      ref: "fixture",
      paths: ["src/client.ts", "src/server.ts", "src/schema.graphql"],
      contents: new Map<string, string>([
        [
          "src/client.ts",
          [
            "export async function loadPosts() {",
            "  return client.query(gql`query Feed { user { posts { title } } }`);",
            "}",
          ].join("\n"),
        ],
        [
          "src/server.ts",
          [
            "export function getUser() { return null; }",
            "export function getPosts() { return []; }",
            "export const resolvers = { Query: { user: getUser }, User: { posts: getPosts } };",
          ].join("\n"),
        ],
        [
          "src/schema.graphql",
          ["type Query { user(id: ID!): User }", "type User { posts: [Post!]! }", "type Post { title: String }"].join("\n"),
        ],
      ]),
    });
    const toTargets = analysis.symbolRelations
      .filter((r) => r.kind === "graphql" && r.from.includes("loadPosts"))
      .map((r) => r.to);
    // root field lands on its handler; the nested field lands on ITS handler
    expect(toTargets.some((t) => t.includes("getUser"))).toBe(true);
    expect(toTargets.some((t) => t.includes("getPosts"))).toBe(true);
    // and the leaf SDL field is linked to its schema definition, not invented
    expect(toTargets.some((t) => t.includes("schema.graphql#graphql:Post.title"))).toBe(true);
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

  test("live-validation regressions: directives/meta-fields are not fields, commented examples are not operations, plain SDL templates register", () => {
    const scan = scanRelationships(
      "src/live.ts",
      [
        "const q = gql`query Feed { user @defer(if: true) { id } __typename __schema { types { name } } }`;",
        "const typeDefs = `type Query { hello: String }`;",
        'const quoted = "type Query { bye: String }";',
        "/** const ex = gql`query Fake { nope }`; */",
        "// const y = gql`query AlsoFake { nope2 }`;",
      ].join("\n"),
      "ts",
    );
    const feed = scan.graphqlOperations.find((o) => o.name === "Feed");
    expect(feed?.fields).toEqual(["user"]);
    expect(scan.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "Query", field: "hello", path: "Query.hello" }),
    );
    expect(scan.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "Query", field: "bye", path: "Query.bye" }),
    );
    expect(scan.graphqlOperations.some((o) => o.name === "Fake" || o.name === "AlsoFake")).toBe(false);
  });

  test("live-validation regressions: Nest/TypeGraphQL arrow decorators and @ResolveField with class context", () => {
    const scan = scanRelationships(
      "src/notification.resolver.ts",
      [
        "@Resolver(() => Notification)",
        "export class NotificationResolver {",
        "  @Query(() => Notification) getNotification() { return {}; }",
        "  @Subscription(() => Notification, { filter(payload) { return true; } }) newNotification(@Args('id') id: string) { return null; }",
        "  @ResolveField(() => String) title() { return ''; }",
        "}",
      ].join("\n"),
      "ts",
    );
    expect(scan.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "query", typeName: "Query", field: "getNotification", handler: "getNotification", returnType: "Notification" }),
    );
    expect(scan.graphqlFields).toContainEqual(
      expect.objectContaining({ operation: "subscription", typeName: "Subscription", field: "newNotification", handler: "newNotification" }),
    );
    expect(scan.graphqlFields).toContainEqual(
      expect.objectContaining({ typeName: "Notification", field: "title", path: "Notification.title", handler: "title", returnType: "String" }),
    );
    expect(scan.graphqlFields.find((f) => f.field === "title")?.operation).toBeUndefined();
  });

  test("engine expands fragment spreads defined in another file", async () => {
    const analysis = await analyzeRepository({
      ref: "fixture",
      paths: ["src/client.ts", "src/fragments.ts", "src/server.ts"],
      contents: new Map<string, string>([
        [
          "src/client.ts",
          [
            "export async function loadFeed() {",
            "  return client.query(gql`query Feed { user { id } ...UserBits }`);",
            "}",
          ].join("\n"),
        ],
        ["src/fragments.ts", "export const UserBits = gql`fragment UserBits on Query { settings { theme } }`;"],
        [
          "src/server.ts",
          [
            "export function getUser() { return null; }",
            "export function getSettings() { return null; }",
            "export const resolvers = { Query: { user: getUser, settings: getSettings } };",
          ].join("\n"),
        ],
      ]),
    });
    const client = analysis.files.find((f) => f.path === "src/client.ts");
    const feed = client?.graphqlOperations?.find((o) => o.name === "Feed");
    expect(feed?.fields).toContain("settings");
    expect(feed?.fields).toContain("user");
    expect(
      analysis.symbolRelations.some(
        (r) => r.kind === "graphql" && r.from.includes("loadFeed") && r.to.includes("getSettings"),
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
