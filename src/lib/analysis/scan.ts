/**
 * A small lexical scanner shared by the polyglot extractor. It gives three
 * views of a source file, all line-for-line aligned:
 *
 * - code: comments removed, strings intact (imports, env reads, table names
 *   live inside string literals — they must stay readable)
 * - callSafe: comments AND string contents blanked, so a call-name search
 *   cannot pick up `println("foo()")` or a commented-out function
 * - depth: brace nesting at the start of each line, used to find function
 *   bodies in every brace language
 *
 * No full language grammar is needed for these three jobs; a honest scanner
 * with per-family comment and string rules is enough, and it is what makes
 * the polyglot call graph possible without 30 heavyweight parsers.
 */

import type { CommentStyle } from "./languages";

export interface ScannedSource {
  code: string[];
  callSafe: string[];
  depth: number[];
}

function blank(from: number, length: number) {
  return " ".repeat(Math.max(0, length - from));
}

export function scanSource(content: string, style: CommentStyle): ScannedSource {
  const raw = content.split("\n");
  const code: string[] = [];
  const callSafe: string[] = [];
  const depth: number[] = [];

  let inBlockComment = false;
  let quote: string | null = null;
  let braces = 0;

  for (const line of raw) {
    depth.push(braces);
    let visible = "";
    let safe = "";
    let i = 0;

    while (i < line.length) {
      if (inBlockComment) {
        const close = style === "html" ? "-->" : "*/";
        if (line.startsWith(close, i)) {
          visible += " ".repeat(close.length);
          safe += " ".repeat(close.length);
          i += close.length;
          inBlockComment = false;
        } else {
          visible += " ";
          safe += " ";
          i += 1;
        }
        continue;
      }

      if (quote) {
        const triple = quote.length === 3;
        if (triple ? line.startsWith(quote, i) : line[i] === quote) {
          const width = quote.length;
          visible += line.slice(i, i + width);
          safe += " ".repeat(width);
          i += width;
          quote = null;
        } else if (!triple && line[i] === "\\" && i + 1 < line.length) {
          visible += line.slice(i, i + 2);
          safe += "  ";
          i += 2;
        } else {
          visible += line[i];
          safe += " ";
          i += 1;
        }
        continue;
      }

      const two = line.slice(i, i + 2);
      const three = line.slice(i, i + 3);

      // Line comments: the rest of the line is blank in both views.
      const lineComment =
        (style === "slash" && two === "//") ||
        (style === "hash" && line[i] === "#") ||
        (style === "dash" && two === "--") ||
        (style === "lisp" && line[i] === ";");
      if (lineComment || (style === "html" && three === "<!--")) {
        if (style === "html" && three === "<!--") {
          inBlockComment = true;
          visible += "   ";
          safe += "   ";
          i += 3;
          continue;
        }
        visible += blank(i, line.length);
        safe += blank(i, line.length);
        break;
      }
      if (style === "slash" && two === "/*") {
        inBlockComment = true;
        visible += "  ";
        safe += "  ";
        i += 2;
        continue;
      }

      // Triple-quoted strings (Python docstrings and multi-line data).
      if (style === "hash" && (three === '"""' || three === "'''")) {
        quote = three;
        visible += three;
        safe += "   ";
        i += 3;
        continue;
      }

      const ch = line[i]!;
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        visible += ch;
        safe += " ";
        i += 1;
        continue;
      }

      if (ch === "{") braces += 1;
      if (ch === "}") braces = Math.max(0, braces - 1);
      visible += ch;
      safe += ch;
      i += 1;
    }

    code.push(visible);
    callSafe.push(safe);
  }

  return { code, callSafe, depth };
}

/** Keywords that are not calls even when followed by a parenthesis. */
const NON_CALLS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "return",
  "sizeof",
  "else",
  "do",
  "catch",
  "with",
  "lock",
  "using",
  "match",
  "case",
  "when",
  "where",
  "select",
  "new",
  "def",
  "fn",
  "func",
  "function",
  "class",
  "struct",
  "interface",
  "enum",
  "impl",
  "trait",
  "type",
  "let",
  "var",
  "const",
  "static",
  "async",
  "await",
  "print",
  "println",
  "fmt",
  "console",
  "log",
  "assert",
  "raise",
  "throw",
]);

/** Call names in a function body: bare identifiers followed by "(". */
export function callsInBody(lines: string[]): string[] {
  const calls = new Set<string>();
  for (const line of lines) {
    for (const match of line.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
      const name = match[1]!;
      if (NON_CALLS.has(name) || name.length < 2) continue;
      calls.add(name);
    }
  }
  return [...calls];
}

/**
 * Finds the body lines of a declaration:
 * - brace languages: from the opening brace until the matching close
 * - Python: from the first line indented past the declaration until dedent
 * - end-keyword languages: until a line that is `end` / `end;` / `done`
 */
export function bodyLines(
  lines: string[],
  startIndex: number,
  kind: "brace" | "indent" | "end-keyword",
): string[] {
  if (startIndex < 0 || startIndex >= lines.length) return [];
  if (kind === "indent") {
    const baseIndent = /^\s*/.exec(lines[startIndex] ?? "")?.[0]?.length ?? 0;
    const body: string[] = [];
    for (let i = startIndex + 1; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (!line.trim()) continue;
      const indent = /^\s*/.exec(line)?.[0].length ?? 0;
      if (indent <= baseIndent) break;
      body.push(line);
    }
    return body;
  }
  if (kind === "end-keyword") {
    const body: string[] = [];
    for (let i = startIndex + 1; i < lines.length; i += 1) {
      const line = lines[i]!.trim();
      if (/^(end|done|endfunction|endsub)\b/i.test(line)) break;
      body.push(lines[i]!);
    }
    return body;
  }
  let open = false;
  let level = 0;
  const body: string[] = [];
  for (let i = startIndex; i < lines.length; i += 1) {
    const line = lines[i]!;
    body.push(line);
    for (const ch of line) {
      if (ch === "{") {
        open = true;
        level += 1;
      } else if (ch === "}") {
        level -= 1;
      }
    }
    if (open && level <= 0) break;
  }
  return open ? body : [];
}
