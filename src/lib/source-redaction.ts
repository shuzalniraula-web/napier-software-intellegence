/** Removes common credential shapes before repository text is sent to an AI provider. */
export function redactSource(content: string) {
  return content
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})\b/g,
      "[REDACTED_SECRET]",
    )
    .replace(
      /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
      "[REDACTED_PRIVATE_KEY]",
    )
    .replace(
      /(\b(?:api[_-]?key|secret|token|password|private[_-]?key|auth[_-]?token|access[_-]?key|secret[_-]?access[_-]?key)\b["']?\s*[:=]\s*)(["'`]?)[A-Za-z0-9_./+=:-]{16,}(["'`]?)/gi,
      "$1[REDACTED_SECRET]",
    )
    .replace(
      /(["'](?:api[_-]?key|secret|token|password|private[_-]?key|auth[_-]?token|access[_-]?key|secret[_-]?access[_-]?key)["']\s*:\s*)(["'`])[A-Za-z0-9_./+=:-]{16,}\2/gi,
      "$1$2[REDACTED_SECRET]$2",
    );
}
