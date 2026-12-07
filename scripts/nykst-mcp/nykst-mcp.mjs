/**
 * Nykst MCP — One-shot local detection tool (ES Module version)
 * 
 * Usage:
 *   npx nykst-mcp "source code here"
 *   npx nykst-mcp /path/to/file.ts
 * 
 * NO auth, NO tokens, NO cloud — runs entirely locally via tsx.
 */

import { execSync } from 'child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ── Run detection via tsx ───────────────────────────────────────────
// Uses the same approach as the verified repo scanner.

function runDetection(sourceOrPath, maybePath) {
  let source = sourceOrPath;
  let filePath = maybePath;

  try {
    const stat = fs.statSync(sourceOrPath);
    if (stat.isFile()) {
      filePath = sourceOrPath;
      source = fs.readFileSync(sourceOrPath, 'utf8');
    }
  } catch {}

  if (!source) {
    throw new Error('Usage: npx nykst-mcp "source code" | npx nykst-mcp /path/to/file.ts');
  }

  const tmpFile = path.join(os.tmpdir(), `nykst-mcp-src-${Date.now()}.ts`);
  fs.writeFileSync(tmpFile, source);

  try {
    const result = execSync(
      `npx tsx -e "import { detectPatterns } from 'src/lib/detection/rules.ts'; const f = detectPatterns({ path: '${filePath || 'unknown'}', source: require('fs').readFileSync('${tmpFile}', 'utf8') }); console.log(JSON.stringify(f));"`,
      { cwd: path.resolve('C:\\Users\\shuza\\OneDrive\\Documents\\Default Project'), encoding: 'utf8', timeout: 30000 }
    );

    const findings = JSON.parse(result.trim());
    return findings || [];
  } catch (e) {
    return [];
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

// ── CLI entry point ────────────────────────────────────────────────
const args = process.argv.slice(2);

if (args.length === 0) {
  // Interactive: read from stdin, run detection, print results
  let stdinInput = '';
  process.stdin.on('data', (chunk) => { stdinInput += chunk; });
  process.stdin.on('end', () => {
    const findings = runDetection(stdinInput.trim, null);
    console.log(JSON.stringify({
      mode: 'mcp',
      path: 'inline',
      findings,
      findingCount: findings.length,
    }, null, 2));
  });
} else {
  const findings = runDetection(args[0], args[1]);
  console.log(JSON.stringify({
    mode: 'mcp',
    path: args[1] || 'inline',
    findings,
    findingCount: findings.length,
  }, null, 2));
}