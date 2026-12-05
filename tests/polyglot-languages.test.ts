/**
 * The analysis reads any stack, not just TypeScript: one repository per
 * language, checked for real dependency edges, service detection and the
 * ecosystem's own test conventions. The TypeScript case guards the original
 * behaviour from regressing.
 */
import { describe, expect, test } from "bun:test";

import { analyzeRepository } from "../src/lib/analysis/engine.server";

type Fixture = { paths: string[]; contents: Record<string, string> };
type Analysis = Awaited<ReturnType<typeof analyzeRepository>>;

async function analyze(fixture: Fixture): Promise<Analysis> {
  return analyzeRepository({
    ref: "fixture",
    paths: fixture.paths,
    contents: new Map(Object.entries(fixture.contents)),
  });
}

/** Every internal import (file, target) pair in the analysis. */
function edgesOf(analysis: Analysis): [string, string][] {
  const out: [string, string][] = [];
  for (const file of analysis.files)
    for (const ref of file.imports)
      if (ref.kind === "internal" && ref.target) out.push([file.path, ref.target]);
  return out;
}

const has = (edges: [string, string][], from: string, to: string) =>
  edges.some(([f, t]) => f === from && t === to);

describe("polyglot analysis", () => {
  test("python: relative, dotted and parent imports become edges", async () => {
    const analysis = await analyze({
      paths: [
        "app/main.py",
        "app/db/models.py",
        "app/db/__init__.py",
        "app/helpers.py",
        "app/utils.py",
        "app/core.py",
      ],
      contents: {
        "app/main.py": `import os\nfrom db.models import User\nfrom . import helpers\nfrom .utils import fmt\n\ndef run():\n    print(os.environ["API_KEY"])\n`,
        "app/db/models.py": `from ..core import base\n\nclass User:\n    pass\n`,
        "app/db/__init__.py": "",
        "app/helpers.py": `def h():\n    pass\n`,
        "app/utils.py": `def fmt(v):\n    return v\n`,
        "app/core.py": `base = 1\n`,
      },
    });
    const edges = edgesOf(analysis);
    expect(has(edges, "app/main.py", "app/db/models.py")).toBe(true);
    expect(has(edges, "app/main.py", "app/helpers.py")).toBe(true);
    expect(has(edges, "app/main.py", "app/utils.py")).toBe(true);
    expect(has(edges, "app/db/models.py", "app/core.py")).toBe(true);
    expect(analysis.envVars.some((e) => e.name === "API_KEY")).toBe(true);
    expect(analysis.files.some((f) => f.classes.includes("User"))).toBe(true);
    expect(analysis.method).toBe("polyglot-patterns");
  });

  test("go: an import inside the module is a directory of files", async () => {
    const analysis = await analyze({
      paths: ["go.mod", "cmd/server/main.go", "internal/db/db.go", "internal/db/queries.go"],
      contents: {
        "go.mod": `module example.com/myapp\n\ngo 1.21\n`,
        "cmd/server/main.go": `package main\n\nimport (\n\t"fmt"\n\t"os"\n\t"example.com/myapp/internal/db"\n\t"github.com/stripe/stripe-go/v78"\n)\n\nfunc main() {\n\t_ = db.Open()\n\tkey := os.Getenv("STRIPE_API_KEY")\n\t_ = key\n}\n`,
        "internal/db/db.go": `package db\n\nfunc Open() error { return nil }\n`,
        "internal/db/queries.go": `package db\n\nfunc All() []int { return nil }\n`,
      },
    });
    const edges = edgesOf(analysis);
    expect(has(edges, "cmd/server/main.go", "internal/db/db.go")).toBe(true);
    expect(has(edges, "cmd/server/main.go", "internal/db/queries.go")).toBe(true);
    expect(analysis.services.map((s) => s.id)).toContain("stripe");
    expect(analysis.envVars.some((e) => e.name === "STRIPE_API_KEY")).toBe(true);
  });

  test("rust: mod declarations and crate paths resolve", async () => {
    const analysis = await analyze({
      paths: ["Cargo.toml", "src/main.rs", "src/server.rs", "src/db.rs", "src/db/pool.rs"],
      contents: {
        "Cargo.toml": `[package]\nname = "myapp"\nversion = "0.1.0"\n`,
        "src/main.rs": `mod server;\nmod db;\n\nuse crate::server::start;\n\nfn main() {\n    start();\n}\n`,
        "src/server.rs": `use crate::db::Pool;\nuse std::collections::HashMap;\n\npub fn start() {}\n`,
        "src/db.rs": `pub mod pool;\npub struct Pool;\n`,
        "src/db/pool.rs": `pub fn connect() {}\n`,
      },
    });
    const edges = edgesOf(analysis);
    expect(has(edges, "src/main.rs", "src/server.rs")).toBe(true);
    expect(has(edges, "src/server.rs", "src/db.rs")).toBe(true);
    expect(has(edges, "src/db.rs", "src/db/pool.rs")).toBe(true);
  });

  test("java and kotlin: package paths resolve under the source root", async () => {
    const analysis = await analyze({
      paths: [
        "src/main/java/com/example/App.java",
        "src/main/java/com/example/service/UserService.java",
        "src/main/java/com/example/service/UserServiceTest.java",
      ],
      contents: {
        "src/main/java/com/example/App.java": `package com.example;\n\nimport com.example.service.UserService;\nimport java.util.List;\n\npublic class App {\n    public static void main(String[] args) {\n        new UserService().find();\n    }\n}\n`,
        "src/main/java/com/example/service/UserService.java": `package com.example.service;\n\npublic class UserService {\n    public List<String> find() { return null; }\n}\n`,
        "src/main/java/com/example/service/UserServiceTest.java": `package com.example.service;\n\npublic class UserServiceTest {}\n`,
      },
    });
    const edges = edgesOf(analysis);
    expect(
      has(
        edges,
        "src/main/java/com/example/App.java",
        "src/main/java/com/example/service/UserService.java",
      ),
    ).toBe(true);
    expect(analysis.files.find((f) => f.path.endsWith("UserServiceTest.java"))?.role).toBe("test");
  });

  test("c and c++: local includes resolve, system headers do not", async () => {
    const analysis = await analyze({
      paths: ["src/main.c", "src/util/math.h", "src/util/math.c"],
      contents: {
        "src/main.c": `#include <stdio.h>\n#include "util/math.h"\n\nint main(void) {\n    return add(1, 2);\n}\n`,
        "src/util/math.h": `int add(int a, int b);\n`,
        "src/util/math.c": `#include "math.h"\n\nint add(int a, int b) { return a + b; }\n`,
      },
    });
    const edges = edgesOf(analysis);
    expect(has(edges, "src/main.c", "src/util/math.h")).toBe(true);
    expect(analysis.files.some((f) => f.functions.includes("add"))).toBe(true);
  });

  test("csharp: a using statement names a namespace of files", async () => {
    const analysis = await analyze({
      paths: ["Program.cs", "MyApp/Services/Calculator.cs"],
      contents: {
        "Program.cs": `using System;\nusing MyApp.Services;\n\nclass Program {\n    static void Main() {\n        new Calculator().Add(1, 2);\n    }\n}\n`,
        "MyApp/Services/Calculator.cs": `namespace MyApp.Services;\n\npublic class Calculator {\n    public int Add(int a, int b) => a + b;\n}\n`,
      },
    });
    expect(has(edgesOf(analysis), "Program.cs", "MyApp/Services/Calculator.cs")).toBe(true);
  });

  test("ruby: require_relative resolves and specs are tests", async () => {
    const analysis = await analyze({
      paths: ["app.rb", "lib/helper.rb", "lib/helper_spec.rb"],
      contents: {
        "app.rb": `require_relative "lib/helper"\nrequire "json"\n\ndef run\n  Helper.new.h\nend\n`,
        "lib/helper.rb": `class Helper\n  def h\n    ENV["API_URL"]\n  end\nend\n`,
        "lib/helper_spec.rb": `require_relative "helper"\n`,
      },
    });
    expect(has(edgesOf(analysis), "app.rb", "lib/helper.rb")).toBe(true);
    expect(analysis.files.find((f) => f.path.endsWith("_spec.rb"))?.role).toBe("test");
    expect(analysis.envVars.some((e) => e.name === "API_URL")).toBe(true);
  });

  test("php: composer PSR-4 maps namespaces onto directories", async () => {
    const analysis = await analyze({
      paths: ["composer.json", "index.php", "src/Services/Mailer.php"],
      contents: {
        "composer.json": `{"autoload": {"psr-4": {"App\\\\": "src/"}}}`,
        "index.php": `<?php\n\nuse App\\Services\\Mailer;\n\nMailer::send();\n`,
        "src/Services/Mailer.php": `<?php\n\nnamespace App\\Services;\n\nclass Mailer {\n    public static function send() {}\n}\n`,
      },
    });
    expect(has(edgesOf(analysis), "index.php", "src/Services/Mailer.php")).toBe(true);
  });

  test("stylesheets: imports compose files, partials included", async () => {
    const analysis = await analyze({
      paths: ["styles/main.scss", "styles/_variables.scss", "styles/mixins/_button.scss"],
      contents: {
        "styles/main.scss": `@import "variables";\n@import "./mixins/button";\n\nbody { color: $color; }\n`,
        "styles/_variables.scss": `$color: red;\n`,
        "styles/mixins/_button.scss": `@mixin button { padding: 4px; }\n`,
      },
    });
    const edges = edgesOf(analysis);
    expect(has(edges, "styles/main.scss", "styles/_variables.scss")).toBe(true);
    expect(has(edges, "styles/main.scss", "styles/mixins/_button.scss")).toBe(true);
  });

  test("services are recognised in any ecosystem's spelling", async () => {
    const analysis = await analyze({
      paths: ["app/pay.py", "app/aws.py", "cmd/main.go"],
      contents: {
        "app/pay.py": `import stripe\nimport os\n\nkey = os.environ.get("STRIPE_API_KEY")\nurl = "https://api.stripe.com/v1/charges"\n`,
        "app/aws.py": `import boto3\n\nclient = boto3.client("s3")\n`,
        "cmd/main.go": `package main\n\nimport "github.com/redis/go-redis/v9"\n\nfunc main() { _ = 0 }\n`,
      },
    });
    const ids = analysis.services.map((s) => s.id);
    expect(ids).toContain("stripe");
    expect(ids).toContain("aws");
    expect(ids).toContain("redis");
  });

  test("cross-file call graph works beyond TypeScript", async () => {
    const py = await analyze({
      paths: ["app/services/email.py", "app/main.py"],
      contents: {
        "app/services/email.py": `class Mailer:\n    def send(self, msg):\n        return msg\n`,
        "app/main.py": `from services.email import Mailer\n\ndef run():\n    m = Mailer()\n    m.send("hi")\n`,
      },
    });
    expect(py.symbolRelations.some((r) => r.kind === "calls")).toBe(true);
    expect(py.symbolRelations.some((r) => r.kind === "method-of" && r.to.endsWith("#Mailer"))).toBe(
      true,
    );

    const go = await analyze({
      paths: ["go.mod", "internal/db/db.go", "cmd/main.go"],
      contents: {
        "go.mod": `module example.com/app\n\ngo 1.21\n`,
        "internal/db/db.go": `package db\n\nfunc Open() error { return nil }\n`,
        "cmd/main.go": `package main\n\nimport "example.com/app/internal/db"\n\nfunc main() {\n    db.Open()\n}\n`,
      },
    });
    expect(
      go.symbolRelations.some(
        (r) => r.kind === "calls" && r.from.includes("main.go") && r.to.includes("db.go"),
      ),
    ).toBe(true);
  });

  test("a call never resolves to a same-named symbol in an unrelated file", async () => {
    const analysis = await analyze({
      paths: ["app/email.py", "app/other.py", "app/main.py"],
      contents: {
        "app/email.py": `class Mailer:\n    def send(self):\n        pass\n`,
        "app/other.py": `class Sender:\n    def send(self):\n        pass\n`,
        "app/main.py": `from email import Mailer\n\ndef run():\n    m = Mailer()\n    m.send()\n`,
      },
    });
    const calls = analysis.symbolRelations.filter((r) => r.kind === "calls");
    expect(calls.some((r) => r.to.startsWith("app/other.py"))).toBe(false);
    expect(calls.some((r) => r.to.startsWith("app/email.py"))).toBe(true);
  });

  test("ORM declarations become data resources in any stack", async () => {
    const analysis = await analyze({
      paths: ["models.py", "blog.py", "query.go", "Account.java"],
      contents: {
        "models.py": `from sqlalchemy import Column\n\nclass User(Base):\n    __tablename__ = "users"\n`,
        "blog.py": `from django.db import models\n\nclass BlogPost(models.Model):\n    pass\n`,
        "query.go": `package main\n\nfunc all() {\n    db.Query("SELECT * FROM orders")\n}\n`,
        "Account.java": `package app;\n\n@javax.persistence.Table(name = "accounts")\npublic class Account {}\n`,
      },
    });
    const ids = analysis.resources.map((r) => r.id);
    expect(ids).toContain("table:users");
    expect(ids).toContain("table:blog_post");
    expect(ids).toContain("table:orders");
    expect(ids).toContain("table:accounts");
    expect(analysis.dataFlows.some((f) => f.destination.includes("users"))).toBe(true);
  });

  test("strings, docstrings and comments cannot invent symbols or calls", async () => {
    const analysis = await analyze({
      paths: ["app.py"],
      contents: {
        "app.py": `# def ghost():\n#     ghost()\nmessage = "notacall() and def phantom(): pass"\n"""\ndef docstring_ghost():\n    pass\n"""\ndef real():\n    return helper()\n`,
      },
    });
    const app = analysis.files[0]!;
    expect(app.functions).not.toContain("ghost");
    expect(app.functions).not.toContain("phantom");
    expect(app.functions).not.toContain("docstring_ghost");
    expect(app.functions).toContain("real");
    expect(app.symbols.find((s) => s.name === "real")?.calls).toContain("helper");
    expect(app.symbols.some((s) => s.calls.includes("notacall"))).toBe(false);
  });

  test("type hierarchies become extends and implements relations", async () => {
    const analysis = await analyze({
      paths: ["models.py", "service.java", "shape.rs", "widget.cs", "server.go", "app.ts"],
      contents: {
        "models.py": `class Base:\n    pass\n\nclass User(Base):\n    pass\n`,
        "service.java": `class Base {}\ninterface Service {}\n\nclass UserService extends Base implements Service {\n    public void run() {}\n}\n`,
        "shape.rs": `trait Draw {}\n\nstruct Circle;\n\nimpl Draw for Circle {}\n`,
        "widget.cs": `class Base {}\ninterface IThing {}\n\nclass Widget : Base, IThing {}\n`,
        "server.go": `type Base struct{}\n\ntype Server struct {\n    Base\n}\n`,
        "app.ts": `class Base {}\n\nclass Child extends Base {}\n`,
      },
    });
    const rels = analysis.symbolRelations.filter(
      (r) => r.kind === "extends" || r.kind === "implements",
    );
    expect(
      rels.some(
        (r) =>
          r.from.endsWith("models.py#User") &&
          r.to.endsWith("models.py#Base") &&
          r.kind === "extends",
      ),
    ).toBe(true);
    expect(
      rels.some(
        (r) =>
          r.from.includes("service.java#UserService") &&
          r.to.includes("service.java#Service") &&
          r.kind === "implements",
      ),
    ).toBe(true);
    expect(
      rels.some(
        (r) =>
          r.from.endsWith("shape.rs#Circle") &&
          r.to.endsWith("shape.rs#Draw") &&
          r.kind === "implements",
      ),
    ).toBe(true);
    expect(rels.some((r) => r.from.includes("widget.cs#Widget") && r.kind === "extends")).toBe(
      true,
    );
    expect(
      rels.some((r) => r.from.endsWith("server.go#Server") && r.to.endsWith("server.go#Base")),
    ).toBe(true);
    expect(rels.some((r) => r.from.includes("app.ts#Child") && r.kind === "extends")).toBe(true);
    expect(rels.some((r) => r.from === r.to)).toBe(false);
  });

  test("a client call connects to the route serving it across languages", async () => {
    const analysis = await analyze({
      paths: ["web/api.ts", "api/main.go", "web/one.ts", "api/two.go"],
      contents: {
        "web/api.ts": `export async function loadUsers() {\n  return fetch("/api/users").then((r) => r.json());\n}\n`,
        "api/main.go": `package main\n\nfunc getUsers() {}\n\nfunc main() {\n    r := mux.NewRouter()\n    r.GET("/api/users", getUsers)\n}\n`,
        "web/one.ts": `export function one() {\n  return fetch("/api/users/42");\n}\n`,
        "api/two.go": `package main\n\nfunc getUser() {}\n\nfunc main() {\n    r.GET("/api/users/{id}", getUser)\n}\n`,
      },
    });
    const http = analysis.symbolRelations.filter((r) => r.kind === "http");
    expect(
      http.some((r) => r.from.startsWith("web/api.ts") && r.to.startsWith("api/main.go")),
    ).toBe(true);
    expect(http.some((r) => r.from.startsWith("web/one.ts") && r.to.startsWith("api/two.go"))).toBe(
      true,
    );
    expect(http.some((r) => r.from.startsWith("api/"))).toBe(false);
  });

  test("typescript keeps the compiler AST path", async () => {
    const analysis = await analyze({
      paths: ["src/app.ts", "src/lib/math.ts"],
      contents: {
        "src/app.ts": `import { add } from "./lib/math";\nimport { z } from "zod";\n\nexport const run = () => add(1, 2);\n`,
        "src/lib/math.ts": `export const add = (a: number, b: number) => a + b;\n`,
      },
    });
    expect(has(edgesOf(analysis), "src/app.ts", "src/lib/math.ts")).toBe(true);
    expect(analysis.method).toBe("typescript-ast");
    const zod = analysis.files
      .find((f) => f.path === "src/app.ts")
      ?.imports.find((r) => r.specifier === "zod");
    expect(zod?.kind).toBe("external");
  });
});
