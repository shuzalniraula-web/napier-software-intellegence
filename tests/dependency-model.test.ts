import { describe, expect, it } from "bun:test";
import { buildDependencyModel, buildIssueDependencyModel } from "../src/lib/dependency-model";
import type { GraphNode } from "../src/lib/graph-data";

const file = (path: string, extra: Record<string, unknown> = {}) => ({
  path,
  language: "typescript",
  loc: 10,
  packageDir: "",
  role: "module",
  imports: [],
  exports: [],
  functions: [],
  classes: [],
  envVars: [],
  services: [],
  resources: [],
  symbols: [],
  httpCalls: [],
  routes: [],
  queueUses: [],
  ...extra,
});

const internal = (target: string) => ({ kind: "internal", target, line: 1, typeOnly: false });
const res = (name: string) => ({ id: `supabase:table:${name}`, line: 1 });
const svc = (id: string, name: string, category: string) => ({
  id, name, category, packages: [], envVars: [], files: [], evidence: [],
});
const table = (name: string) => ({
  id: `supabase:table:${name}`, kind: "table", name, service: "supabase", definedIn: [], uses: [],
});

// billing: payments (routes) -> billing (lib) -> ledger/core (lib)
//          payments (routes) -> invoices (routes) -> refunds (routes) -> payments
// auth shares Supabase + orders with billing; gateway shares Auth0 + users
// with auth only, so gateway is indirectly coupled to billing (2 hops).
const billingAnalysis = {
  files: [
    file("src/routes/api/payments.ts", {
      imports: [internal("src/lib/billing.ts"), internal("src/routes/api/invoices.ts")],
      services: ["supabase", "stripe"],
      resources: [res("orders")],
      httpCalls: [{ method: "POST", path: "/api/orders", line: 5 }],
      queueUses: [{ topic: "order-created", role: "produce", line: 9 }],
    }),
    file("src/routes/api/invoices.ts", { imports: [internal("src/routes/api/refunds.ts")] }),
    file("src/routes/api/refunds.ts", { imports: [internal("src/routes/api/payments.ts")] }),
    file("src/lib/billing.ts", { imports: [internal("src/lib/ledger/core.ts")] }),
    file("src/lib/ledger/core.ts"),
  ],
  services: [svc("supabase", "Supabase", "database"), svc("stripe", "Stripe", "payments")],
  resources: [table("orders")],
};

const authAnalysis = {
  files: [
    file("src/lib/session.ts", {
      services: ["supabase", "auth0"],
      resources: [res("orders"), res("users")],
    }),
  ],
  services: [svc("supabase", "Supabase", "database"), svc("auth0", "Auth0", "auth")],
  resources: [table("orders"), table("users")],
};

const gatewayAnalysis = {
  files: [
    file("src/lib/router.ts", {
      services: ["auth0"],
      resources: [res("users")],
      routes: [{ method: "POST", path: "/api/orders", line: 1 }],
      queueUses: [{ topic: "order-created", role: "consume", line: 3 }],
    }),
  ],
  services: [svc("auth0", "Auth0", "auth")],
  resources: [table("users")],
};

const rows = [
  { repository_full_name: "acme/billing", context: { analysis: billingAnalysis } },
  { repository_full_name: "acme/auth-service", context: { analysis: authAnalysis } },
  { repository_full_name: "acme/gateway", context: { analysis: gatewayAnalysis } },
];

const node = (extra: Record<string, unknown>) =>
  ({
    id: "n1",
    label: "billing",
    kind: "service",
    summary: "",
    owners: [],
    dependencies: [],
    dependents: [],
    blast: { services: 0, modules: 0, files: 0, teams: 0, level: "Low" },
    expandable: true,
    ...extra,
  }) as unknown as GraphNode;

describe("dependency model (hidden chains only)", () => {
  it("repo node: indirectly-coupled repos + shared-data coupling, no infra inventory", () => {
    const model = buildDependencyModel(node({ repo: "acme/billing" }), { contextRows: rows });
    expect(model.hasAnalysis).toBe(true);
    expect(model.groups.map((g) => g.label)).toEqual([
      "Indirectly coupled",
      "Shared data coupling",
    ]);
    const indirect = model.groups[0]!;
    expect(indirect.items.map((i) => i.label)).toEqual(["gateway"]);
    expect(indirect.items[0]!.sub).toContain("2 hops");
    expect(indirect.items[0]!.sub).toContain("via auth-service");
    const coupling = model.groups[1]!;
    expect(coupling.items.map((i) => i.label)).toEqual(["orders"]);
    expect(coupling.items[0]!.sub).toContain("auth-service");
    expect(model.total).toBe(2);
    // obvious infra/service inventory is deliberately not shown here
    expect(model.groups.map((g) => g.label)).not.toContain("Databases");
    expect(model.groups.map((g) => g.label)).not.toContain("Payments");
    // direct cross-repo links stay on the left, honestly labeled
    expect(model.usedByTitle).toBe("Connected repositories");
    expect(model.usedBy.map((i) => i.label)).toEqual(["auth-service"]);
    expect(model.usedBy[0]!.sub).toContain("Supabase");
  });

  it("file node: other-domain transitive deps, deep same-domain chain, real importers", () => {
    const model = buildDependencyModel(
      node({
        id: "f1",
        label: "payments.ts",
        kind: "file",
        repo: "acme/billing",
        detail: { path: "src/routes/api/payments.ts" },
      }),
      { contextRows: rows },
    );
    expect(model.groups.map((g) => g.label)).toEqual([
      "Other repositories",
      "Other domains",
      "Deep chain here",
    ]);
    // cross-repo chains: direct HTTP handler in gateway (1 hop), plus
    // payments -> orders table -> session (auth) -> users table -> router
    const otherRepos = model.groups[0]!;
    expect(otherRepos.items.map((i) => i.label)).toEqual([
      "src/lib/router.ts",
      "src/lib/session.ts",
    ]);
    expect(otherRepos.items[0]!.sub).toContain("gateway");
    expect(otherRepos.items[0]!.sub).toContain("POST /api/orders");
    expect(otherRepos.items[1]!.sub).toContain("auth-service");
    expect(otherRepos.items[1]!.sub).toContain("via orders");
    const other = model.groups[1]!;
    expect(other.items.map((i) => i.label)).toEqual([
      "src/lib/billing.ts",
      "src/lib/ledger/core.ts",
    ]);
    expect(other.items[0]!.sub).toContain("lib");
    expect(other.items[1]!.sub).toContain("2 hops");
    const deep = model.groups[2]!;
    expect(deep.items.map((i) => i.label)).toEqual(["src/routes/api/refunds.ts"]);
    // direct same-domain import (invoices, 1 hop) is obvious -> not listed
    expect(model.groups.flatMap((g) => g.items.map((i) => i.label))).not.toContain(
      "src/routes/api/invoices.ts",
    );
    // used-by: other-repository impact first (the Sarojni->Tokyo direction),
    // then same-repo transitive importers, all with hop/domain proof
    expect(model.usedByTitle).toBe("Used by");
    // router is reached first: payments produces order-created for it (2 hops)
    expect(model.usedBy.map((i) => i.label)).toEqual([
      "src/lib/router.ts",
      "src/lib/session.ts",
      "src/routes/api/refunds.ts",
      "src/routes/api/invoices.ts",
    ]);
    expect(model.usedBy[0]!.sub).toContain("gateway");
    expect(model.usedBy[0]!.sub).toContain("via order-created");
    expect(model.usedBy[1]!.sub).toContain("auth-service");
    expect(model.usedBy[1]!.sub).toContain("via orders");
    expect(model.usedBy[2]!.sub).toContain("routes");
    expect(model.usedBy[2]!.sub).toContain("1 hop");
  });

  it("consumer file in another repo: producer appears via the topic, proven", () => {
    const model = buildDependencyModel(
      node({
        id: "f2",
        label: "router.ts",
        kind: "file",
        repo: "acme/gateway",
        detail: { path: "src/lib/router.ts" },
      }),
      { contextRows: rows },
    );
    const otherRepos = model.groups.find((g) => g.label === "Other repositories");
    expect(otherRepos).toBeDefined();
    const producer = otherRepos!.items.find((i) => i.label === "src/routes/api/payments.ts");
    expect(producer).toBeDefined();
    expect(producer!.sub).toContain("billing");
    expect(producer!.sub).toContain("via order-created");
    // the producer is this consumer's dependency via the topic — and also
    // its direct HTTP caller (handler->caller impact edge, 1 hop)
    const caller = model.usedBy.find((i) => i.label === "src/routes/api/payments.ts");
    expect(caller).toBeDefined();
    expect(caller!.sub).toContain("POST /api/orders");
  });

  it("GraphQL: client operation in another repo links to the file serving its root fields, proven by via label", () => {
    const apiAnalysis = {
      files: [
        file("src/schema.graphql", {
          graphqlFields: [
            { operation: "query", typeName: "Query", field: "user", line: 1 },
            { operation: "mutation", typeName: "Mutation", field: "login", line: 2 },
          ],
        }),
        file("src/resolvers.ts", {
          graphqlFields: [
            { operation: "query", typeName: "Query", field: "getUser", handler: "getUser", line: 3 },
          ],
        }),
      ],
      services: [],
      resources: [],
    };
    const webAnalysis = {
      files: [
        file("src/pages/home.tsx", {
          graphqlOperations: [
            { operation: "query", name: "GetUser", fields: ["user", "getUser", "noSuchField"], line: 4 },
          ],
        }),
      ],
      services: [],
      resources: [],
    };
    const gqlRows = [
      { repository_full_name: "acme/api", context: { analysis: apiAnalysis } },
      { repository_full_name: "acme/web", context: { analysis: webAnalysis } },
    ];

    // Server side: clicking the schema file shows the client file (another
    // repo) as Used by, via the exact GraphQL field it calls. The field with
    // no server definition (noSuchField) produces no edge anywhere.
    const serverModel = buildDependencyModel(
      node({
        id: "s1",
        label: "schema.graphql",
        kind: "file",
        repo: "acme/api",
        detail: { path: "src/schema.graphql" },
      }),
      { contextRows: gqlRows },
    );
    const caller = serverModel.usedBy.find((i) => i.label === "src/pages/home.tsx");
    expect(caller).toBeDefined();
    expect(caller!.sub).toContain("web");
    expect(caller!.sub).toContain("via GraphQL query.user");
    expect(serverModel.groups.flatMap((g) => g.items.map((i) => i.sub ?? ""))).not.toContain(
      expect.stringContaining("noSuchField"),
    );

    // Client side: the operation's fields appear as dependencies in the
    // other repository — both the SDL file and the resolver file.
    const clientModel = buildDependencyModel(
      node({
        id: "c1",
        label: "home.tsx",
        kind: "file",
        repo: "acme/web",
        detail: { path: "src/pages/home.tsx" },
      }),
      { contextRows: gqlRows },
    );
    const otherRepos = clientModel.groups.find((g) => g.label === "Other repositories");
    expect(otherRepos).toBeDefined();
    const viaUser = otherRepos!.items.find((i) => i.label === "src/schema.graphql");
    expect(viaUser).toBeDefined();
    expect(viaUser!.sub).toContain("via GraphQL query.user");
    const viaGetUser = otherRepos!.items.find((i) => i.label === "src/resolvers.ts");
    expect(viaGetUser).toBeDefined();
    expect(viaGetUser!.sub).toContain("via GraphQL query.getUser");
  });

  it("GraphQL nested: selection paths walk the server schema to nested field files in another repo", () => {
    const apiAnalysis = {
      files: [
        file("src/schema.graphql", {
          graphqlFields: [
            { operation: "query", typeName: "Query", field: "user", path: "Query.user", returnType: "User", line: 1 },
            { typeName: "User", field: "posts", path: "User.posts", returnType: "Post", line: 2 },
            { typeName: "Post", field: "title", path: "Post.title", returnType: "String", line: 3 },
          ],
        }),
        file("src/resolvers.ts", {
          // only the nested field lives here, so the via label must name it
          graphqlFields: [
            { typeName: "User", field: "posts", path: "User.posts", handler: "getPosts", line: 2 },
          ],
        }),
      ],
      services: [],
      resources: [],
    };
    const webAnalysis = {
      files: [
        file("src/pages/feed.tsx", {
          graphqlOperations: [
            {
              operation: "query",
              name: "Feed",
              fields: ["user"],
              selections: ["user", "user.posts", "user.posts.title"],
              line: 4,
            },
          ],
        }),
      ],
      services: [],
      resources: [],
    };
    const gqlRows = [
      { repository_full_name: "acme/api", context: { analysis: apiAnalysis } },
      { repository_full_name: "acme/web", context: { analysis: webAnalysis } },
    ];

    // Clicking the resolver file that serves User.posts shows the client in
    // the other repo as Used by, proven via the nested field — not just the
    // root query.
    const resolverModel = buildDependencyModel(
      node({
        id: "r1",
        label: "resolvers.ts",
        kind: "file",
        repo: "acme/api",
        detail: { path: "src/resolvers.ts" },
      }),
      { contextRows: gqlRows },
    );
    const caller = resolverModel.usedBy.find((i) => i.label === "src/pages/feed.tsx");
    expect(caller).toBeDefined();
    expect(caller!.sub).toContain("web");
    expect(caller!.sub).toContain("via GraphQL User.posts");

    // From the client side, both serving files in the API repo appear.
    const clientModel = buildDependencyModel(
      node({
        id: "c1",
        label: "feed.tsx",
        kind: "file",
        repo: "acme/web",
        detail: { path: "src/pages/feed.tsx" },
      }),
      { contextRows: gqlRows },
    );
    const otherRepos = clientModel.groups.find((g) => g.label === "Other repositories");
    expect(otherRepos).toBeDefined();
    expect(otherRepos!.items.map((i) => i.label)).toContain("src/resolvers.ts");
    expect(otherRepos!.items.map((i) => i.label)).toContain("src/schema.graphql");
    expect(
      otherRepos!.items.find((i) => i.label === "src/resolvers.ts")!.sub,
    ).toContain("via GraphQL User.posts");
  });

  it("GraphQL union: a successful nested walk in one repo does not hide root-field servers in another", () => {
    // Live-validation regression: the selections walk early-returned, so a
    // code-first server (no SDL return types to walk) vanished from the
    // graph whenever any other repo's schema walk succeeded.
    const rows2 = [
      {
        repository_full_name: "acme/api-b",
        context: {
          analysis: {
            files: [
              file("src/resolvers.ts", {
                graphqlFields: [
                  { operation: "query", typeName: "Query", field: "author", path: "Query.author", handler: "author", line: 1 },
                ],
              }),
            ],
            services: [],
            resources: [],
          },
        },
      },
      {
        repository_full_name: "acme/api-c",
        context: {
          analysis: {
            files: [
              file("src/schema.graphql", {
                graphqlFields: [
                  { operation: "query", typeName: "Query", field: "author", path: "Query.author", returnType: "User", line: 1 },
                  { typeName: "User", field: "name", path: "User.name", returnType: "String", line: 2 },
                ],
              }),
            ],
            services: [],
            resources: [],
          },
        },
      },
      {
        repository_full_name: "acme/web",
        context: {
          analysis: {
            files: [
              file("src/feed.tsx", {
                graphqlOperations: [
                  { operation: "query", fields: ["author"], selections: ["author", "author.name"], line: 1 },
                ],
              }),
            ],
            services: [],
            resources: [],
          },
        },
      },
    ];
    const model = buildDependencyModel(
      node({
        id: "c1",
        label: "feed.tsx",
        kind: "file",
        repo: "acme/web",
        detail: { path: "src/feed.tsx" },
      }),
      { contextRows: rows2 as never },
    );
    const otherRepos = model.groups.find((g) => g.label === "Other repositories");
    expect(otherRepos).toBeDefined();
    const labels = otherRepos!.items.map((i) => i.label);
    expect(labels).toContain("src/schema.graphql");
    expect(labels).toContain("src/resolvers.ts");
    expect(otherRepos!.items.find((i) => i.label === "src/resolvers.ts")!.sub).toContain(
      "via GraphQL query.author",
    );
  });

  it("no analysis: falls back to stored graph edges only, never invents", () => {
    const x = node({ id: "x1", label: "X service" });
    const y = node({ id: "y1", label: "Y service" });
    const model = buildDependencyModel(
      node({ dependencies: ["x1"], dependents: ["y1"] }),
      { allNodes: new Map([["x1", x], ["y1", y]]) },
    );
    expect(model.hasAnalysis).toBe(false);
    expect(model.groups).toHaveLength(1);
    expect(model.groups[0]!.items.map((i) => i.label)).toEqual(["X service"]);
    expect(model.usedBy.map((i) => i.label)).toEqual(["Y service"]);
  });

  it("issue anchor: touched files win, center is the issue, reason is stated", () => {
    const model = buildIssueDependencyModel(
      {
        title: "Payments endpoint rejects valid Amex cards",
        number: "42",
        state: "open",
        repoFull: "acme/billing",
        touched: ["src/routes/api/payments.ts"],
        extra: [],
        body: "",
      },
      rows,
    );
    expect(model.centerLabel).toBe("Payments endpoint rejects valid Amex cards");
    expect(model.centerSub).toContain("#42");
    expect(model.scopeNote).toContain("Starts from 1 linked file(s) — files this issue touched");
    expect(model.groups.map((g) => g.label)).toContain("Other repositories");
    expect(model.usedBy.map((i) => i.label)).toContain("src/lib/router.ts");
  });

  it("issue anchor: no file link falls back to repository chains, stated honestly", () => {
    const model = buildIssueDependencyModel(
      {
        title: "Fly.io Launch config files",
        number: "53",
        state: "open",
        repoFull: "acme/billing",
        touched: [],
        extra: [],
        body: "no paths here",
      },
      rows,
    );
    expect(model.scopeNote).toContain(
      "No file link found in this issue — showing whole-repo links",
    );
    expect(model.groups.map((g) => g.label)).toContain("Indirectly coupled");
  });

  it("empty analysis produces empty groups, not fake dependencies", () => {
    const model = buildDependencyModel(node({ repo: "acme/billing" }), {
      contextRows: [{ repository_full_name: "acme/billing", context: { analysis: { files: [], services: [], resources: [] } } }],
    });
    expect(model.groups).toEqual([]);
    expect(model.total).toBe(0);
    expect(model.usedBy).toEqual([]);
  });
});
