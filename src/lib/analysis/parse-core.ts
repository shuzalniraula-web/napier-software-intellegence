import type TS from "typescript";

// Parser implementation shared by the Worker and the browser. The TypeScript
// compiler itself is injected by ./parse so neither bundle has to bundle the
// Node-only module entry point.
let ts: typeof TS;

export function setParser(api: typeof TS) {
  ts = api;
}

export interface RawImport {
  specifier: string;
  line: number;
  typeOnly: boolean;
  dynamic: boolean;
  /** named value bindings: import { a, b as c } -> ["a", "b"] */
  names: string[];
  /** true for import * as ns or export * from */
  namespace: boolean;
  /** local name of the default import, when there is one */
  defaultName: string | null;
}

export interface RawDataCall {
  /** "table" and "model" are the polyglot ORM/SQL spellings of a data use. */
  method: "from" | "rpc" | "storage" | "prisma" | "table" | "model";
  name: string;
  receiver: string;
  line: number;
}

export interface RawSymbol {
  name: string;
  kind: "function" | "class" | "method";
  line: number;
  calls: string[];
}

export interface ParsedSource {
  imports: RawImport[];
  exports: string[];
  /** "value" for runtime exports (function/class/const), "type" for interface/type/enum */
  exportKinds: Record<string, "value" | "type">;
  functions: string[];
  classes: string[];
  envVars: { name: string; line: number }[];
  urls: { host: string; line: number }[];
  dataCalls: RawDataCall[];
  symbols: RawSymbol[];
  loc: number;
}

const PRISMA_OPERATIONS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "create",
  "createMany",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
]);

function scriptKind(path: string) {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (/\.[mc]?ts$/.test(path)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

function hasModifier(node: TS.Node, kind: TS.SyntaxKind) {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function literalText(node: TS.Node | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function bindingNames(name: TS.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name),
  );
}

const URL_PATTERN = /^https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?=[/:?#]|$)/i;

/** Extracts structural facts from one JS/TS source file using the TypeScript parser. */
export function parseSource(path: string, content: string): ParsedSource {
  const sf = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, false, scriptKind(path));
  const lineOf = (node: TS.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const result: ParsedSource = {
    imports: [],
    exports: [],
    exportKinds: {},
    functions: [],
    classes: [],
    envVars: [],
    urls: [],
    dataCalls: [],
    symbols: [],
    loc: content.split("\n").filter((line) => line.trim()).length,
  };
  const exports = new Set<string>();
  const typeNames = new Set<string>();
  const namedBindings = (bindings: TS.Node | undefined) => {
    const out: { names: string[]; namespace: boolean; defaultName: string | null } = {
      names: [],
      namespace: false,
      defaultName: null,
    };
    if (!bindings) return out;
    if (ts.isImportClause(bindings)) {
      if (bindings.name) out.defaultName = bindings.name.text;
      if (bindings.namedBindings) {
        if (ts.isNamespaceImport(bindings.namedBindings)) out.namespace = true;
        else
          for (const element of bindings.namedBindings.elements)
            if (!element.isTypeOnly) out.names.push((element.propertyName ?? element.name).text);
      }
      return out;
    }
    if (ts.isNamedExports(bindings)) {
      for (const element of bindings.elements)
        out.names.push((element.propertyName ?? element.name).text);
      return out;
    }
    if (ts.isNamespaceExport(bindings)) out.namespace = true;
    return out;
  };
  const calledNames = (body: TS.Node | undefined) => {
    const names = new Set<string>();
    if (!body) return [];
    const collect = (node: TS.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression))
        names.add(node.expression.text);
      ts.forEachChild(node, collect);
    };
    collect(body);
    return [...names].slice(0, 80);
  };

  for (const statement of sf.statements) {
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
    if (ts.isFunctionDeclaration(statement)) {
      if (statement.name) {
        result.functions.push(statement.name.text);
        result.symbols.push({
          name: statement.name.text,
          kind: "function",
          line: lineOf(statement),
          calls: calledNames(statement.body),
        });
      }
      if (exported) exports.add(isDefault ? "default" : (statement.name?.text ?? "default"));
    } else if (ts.isClassDeclaration(statement)) {
      if (statement.name) {
        result.classes.push(statement.name.text);
        result.symbols.push({
          name: statement.name.text,
          kind: "class",
          line: lineOf(statement),
          calls: [],
        });
        for (const member of statement.members) {
          if (ts.isMethodDeclaration(member) && member.name && ts.isIdentifier(member.name)) {
            result.symbols.push({
              name: `${statement.name.text}.${member.name.text}`,
              kind: "method",
              line: lineOf(member),
              calls: calledNames(member.body),
            });
          }
        }
      }
      if (exported) exports.add(isDefault ? "default" : (statement.name?.text ?? "default"));
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const names = bindingNames(declaration.name);
        const init = declaration.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          result.functions.push(...names);
          for (const name of names)
            result.symbols.push({
              name,
              kind: "function",
              line: lineOf(declaration),
              calls: calledNames(init.body),
            });
        }
        if (exported) names.forEach((name) => exports.add(name));
      }
    } else if (
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement)
    ) {
      if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement))
        typeNames.add(statement.name.text);
      if (exported) exports.add(statement.name.text);
    } else if (ts.isExportAssignment(statement)) {
      exports.add("default");
    } else if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause))
        statement.exportClause.elements.forEach((element) => exports.add(element.name.text));
    }
  }

  const visit = (node: TS.Node) => {
    if (ts.isImportDeclaration(node)) {
      const specifier = literalText(node.moduleSpecifier);
      if (specifier !== null) {
        const clause = node.importClause;
        const namedTypeOnly =
          !!clause &&
          !clause.name &&
          !!clause.namedBindings &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((element) => element.isTypeOnly);
        result.imports.push({
          specifier,
          line: lineOf(node),
          typeOnly: Boolean(clause?.isTypeOnly) || namedTypeOnly,
          dynamic: false,
          ...namedBindings(clause),
        });
      }
      return;
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const specifier = literalText(node.moduleSpecifier);
      if (specifier !== null) {
        result.imports.push({
          specifier,
          line: lineOf(node),
          typeOnly: node.isTypeOnly,
          dynamic: false,
          ...namedBindings(node.exportClause),
        });
        if (!node.exportClause) exports.add(`* from ${specifier}`);
        else if (ts.isNamedExports(node.exportClause))
          node.exportClause.elements.forEach((element) => exports.add(element.name.text));
      }
      return;
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const specifier = literalText(node.moduleReference.expression);
      if (specifier !== null)
        result.imports.push({
          specifier,
          line: lineOf(node),
          typeOnly: node.isTypeOnly,
          dynamic: false,
          names: [],
          namespace: false,
          defaultName: null,
        });
      return;
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const firstArg = literalText(node.arguments[0]);
      if (callee.kind === ts.SyntaxKind.ImportKeyword && firstArg !== null) {
        result.imports.push({
          specifier: firstArg,
          line: lineOf(node),
          typeOnly: false,
          dynamic: true,
          names: [],
          namespace: true,
          defaultName: null,
        });
      } else if (ts.isIdentifier(callee) && callee.text === "require" && firstArg !== null) {
        result.imports.push({
          specifier: firstArg,
          line: lineOf(node),
          typeOnly: false,
          dynamic: false,
          names: [],
          namespace: true,
          defaultName: null,
        });
      } else if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text;
        const receiver = callee.expression.getText(sf).replace(/\s+/g, "").slice(0, 120);
        if ((method === "from" || method === "rpc") && firstArg !== null) {
          result.dataCalls.push({
            method: method === "from" && /\.storage$/.test(receiver) ? "storage" : method,
            name: firstArg,
            receiver,
            line: lineOf(node),
          });
        } else if (
          PRISMA_OPERATIONS.has(method) &&
          ts.isPropertyAccessExpression(callee.expression) &&
          !callee.expression.name.text.startsWith("$")
        ) {
          const root = callee.expression.expression.getText(sf);
          if (/(^|\.)(prisma|db)$/i.test(root))
            result.dataCalls.push({
              method: "prisma",
              name: callee.expression.name.text,
              receiver: root,
              line: lineOf(node),
            });
        } else if (method === "get" && callee.expression.getText(sf) === "Deno.env" && firstArg) {
          result.envVars.push({ name: firstArg, line: lineOf(node) });
        }
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      const owner = node.expression.getText(sf);
      if (owner === "process.env" || owner === "import.meta.env")
        result.envVars.push({ name: node.name.text, line: lineOf(node) });
    } else if (ts.isElementAccessExpression(node)) {
      const owner = node.expression.getText(sf);
      const key = literalText(node.argumentExpression);
      if ((owner === "process.env" || owner === "import.meta.env") && key)
        result.envVars.push({ name: key, line: lineOf(node) });
    } else if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node)
    ) {
      const match = URL_PATTERN.exec(node.text);
      if (match?.[1]) result.urls.push({ host: match[1].toLowerCase(), line: lineOf(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  result.exports = [...exports];
  result.exportKinds = Object.fromEntries(
    [...exports]
      .filter((name) => !name.startsWith("* from "))
      .map((name) => [name, typeNames.has(name) ? "type" : "value"]),
  );
  return result;
}

/** Parses tsconfig/jsconfig text, tolerating comments and trailing commas. */
export function parseJsonc(text: string): Record<string, unknown> | null {
  const parsed = ts.parseConfigFileTextToJson("config.json", text);
  return parsed.error ? null : ((parsed.config ?? null) as Record<string, unknown> | null);
}
