/** Removes common credential shapes before repository text is sent to an AI provider. */
export function redactSource(content: string) {
  return content
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})\b/g,
      "[REDACTED_SECRET]",
    )
    .replace(
      /(\b(?:api[_-]?key|secret|token|password|private[_-]?key)\b\s*[:=]\s*)(["'`]?)[A-Za-z0-9_./+=:-]{16,}(["'`]*)/gi,
      "$1[REDACTED_SECRET]",
    );
}
