# Live GraphQL Validation — Real Repos, Not Fixtures

Run against shallow clones analyzed with the production engine
(`analyzeRepository`) and matched with the same dependency-model code the
graph UI and pre-write packets use. Pooled matching below treats the three
clones as one workspace, which is also the main caveat (see False positives).

| Repo | Commit | Source files | Operations | Field defs | Intra-repo GraphQL edges |
|---|---|---|---|---|---|
| apollographql/apollo-server (sparse: server + integration-testsuite src) | `a1803e7` | 109 | 51 | 137 | 104 |
| urql-graphql/urql (sparse: core/urql/graphcache) | `e8c80b4` | 49 | 16 | 0 | 0 |
| nestjs/graphql (full tree) | `6fade6b` | 875 | 97 | 759 | 1,010 |

Pooled operation→definition matching (root fields): **164 operations,
140 fully matched; 161 of 186 root fields matched.** Dependency-model
spot checks (server file → client file in another repo): **8/8** produced
the expected `via GraphQL …` chain.

urql has zero definitions by construction — it is a client library; its
operations correctly match nothing intra-repo.

## Bugs found on real code and fixed (each with a regression test)

1. **Directive names collected as fields.** `@defer`/`@include` names were
   tokenized as root fields (`query (testString, defer)`). Directives are
   now skipped in both selection walkers; introspection meta-fields
   (`__typename`, `__schema`, `__type`) are also excluded.
2. **Plain-template SDL missed.** `const typeDefs = \`type Query { … }\``
   (no `gql` tag) and quoted SDL strings produced no definitions. Apollo
   field defs rose 74 → 137 after extraction was widened.
3. **Commented example code extracted as operations.** JSDoc examples in
   urql's client were scanned as real operations. Extraction now filters
   out anything starting inside a `//` or `/* */` comment (string-aware
   span scan), for both documents and decorator/resolver scans.
4. **Nest/TypeGraphQL arrow decorators missed.** `@Query(() => Recipe)`,
   `@Subscription(() => T, { filter… })`, and `@ResolveField` inside
   `@Resolver(() => T)` classes did not match the old regex. The decorator
   scanner is now balanced-paren based, records handler names and arrow
   return types, and resolves `@ResolveField`/`@FieldResolver` types from
   their enclosing `@Resolver` class. Handler-bearing defs across the
   clones rose 45 → 399 (of 416 raw decorator occurrences; the remainder
   are in comments or test strings the harness regex also counts).
5. **Nested-walk early return hid root servers.** When a selection walk
   succeeded in one repo, root-field servers in other repos were dropped.
   Matching now unions walk hits with root hits (dedupe keeps the more
   specific nested `via` label), and decorator defs carry return types so
   code-first servers are walkable too.

Cross-file fragment spreads (fragment defined in another file, urql/Apollo
style) now expand root fields repo-wide in the engine; regression test
covers the exact shape.

## False positives observed

Pooled across three *unrelated* open-source repos, generic root names
collide: `hello`, `user`, `users`, `count`, `field`, `test`, `id` matched
definition files in other clones that have nothing to do with the client.
That is the known cost of operation+field matching (the same trade-off HTTP
route matching makes): inside a real team workspace the repos share an
actual system, so collisions are far rarer — but a generic field name in an
unrelated workspace repo will still link. Treat `via GraphQL query.<generic>`
hits on common names with skepticism; nested-walk hits
(`via GraphQL User.posts`) are schema-proven and much stronger evidence.

## Remaining blind spots (honest list)

- **Dynamic documents:** 19 interpolated `gql` templates with `${…}` in the
  clones are skipped entirely — a document built at runtime is unknown, by
  design, never guessed.
- **Fragment-internal nested selections** are not expanded into selection
  paths (root fields from fragments are). A nested field reached only
  through a fragment still pairs at root level only.
- **Unmatched fields are mostly test fixtures:** intentionally invalid
  fields (`nonExistentField`, `invalidSubscriptionField`), mock-executor
  schemas constructed inline in urql tests, and fields whose servers live
  in repos outside the clone set.
- **Other frameworks:** decorator support covers Nest/TypeGraphQL-style
  capital decorators and Ariadne's `@query.field`. Strawberry, Apollo
  Federation `@key` entity resolvers beyond SDL, and schema-first servers
  that build SDL by string concatenation (`typeDefs: [a, b].join()`) are
  not parsed; their SDL files still pair when present as `.graphql`.
- Introspection (`__schema`/`__type`) and federation `_Service.sdl` are
  recorded from SDL but are meta-fields, not client contracts.

## Regression tests added from these findings

In `tests/relationships-scan.test.ts`: directive/meta-field exclusion,
comment-span filtering, plain/quoted SDL templates, Nest/TypeGraphQL arrow
decorators + `@ResolveField` class context, cross-file fragment expansion
(engine). In `tests/dependency-model.test.ts`: nested-walk/root-fallback
union across repos. All 571+ pre-existing tests stayed green (572+ with
the new ones).
