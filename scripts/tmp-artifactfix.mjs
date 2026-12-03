import { readFileSync, writeFileSync } from "node:fs";
const path = "src/routes/artifact.$id.tsx";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
text = text.replace(
  "function rows(value: unknown): Array<Record<string, unknown>> {\n  return Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];\n}",
  `function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
}

function reasonText(reason: Record<string, unknown>) {
  if (typeof reason === "string") return reason;
  for (const key of ["note", "text", "message", "reason"])
    if (typeof reason[key] === "string") return String(reason[key]);
  return Object.values(reason).find((value) => typeof value === "string") ?? JSON.stringify(reason);
}

function label(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return String(object.path ?? object.name ?? object.label ?? JSON.stringify(object));
  }
  return String(value ?? "—");
}`,
);
text = text.replace(
  "{String(Object.values(reason)[0] ?? reason)}",
  "{reasonText(reason)}",
);
text = text.replace(
  "{String(impact.typeOnlyDependents ?? 0)}",
  "{String(impact.typeOnlyDependents ?? impact.type_only_dependents ?? 0)}",
);
text = text.replace(
  "{entrypoints.map((e) => String(e.path)).join(\", \")}",
  "{entrypoints.map(label).join(\", \")}",
);
writeFileSync(path, text);
console.log("artifact rendering fixed");