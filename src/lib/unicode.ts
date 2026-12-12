/**
 * Unicode safety at the JavaScript ↔ Rust boundary.
 *
 * JS strings are UTF-16. A naive `str.slice(0, 240)` can cut an emoji in the
 * middle of its surrogate pair, leaving a lone high/low surrogate.
 * `JSON.stringify` then emits `\ud83d` without its partner, which Rust's
 * serde_json correctly rejects with "unexpected end of hex escape".
 *
 * Every GitHub-derived string that crosses into a Rust schema must pass
 * through `sanitizeUnicode`; previews must use `safeTruncate` (code points,
 * not code units).
 */

/** Replace unpaired UTF-16 surrogates with U+FFFD so JSON stays valid. */
export function sanitizeUnicode(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value.charAt(i) + value.charAt(i + 1);
        i += 1; // keep the valid pair intact
      } else {
        out += "\uFFFD";
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += "\uFFFD"; // orphan low surrogate
    } else {
      out += value.charAt(i);
    }
  }
  return out;
}

/** Truncate by Unicode code points, never splitting a surrogate pair. */
export function safeTruncate(value: string, maxCodePoints: number): string {
  const clean = sanitizeUnicode(value);
  const points = Array.from(clean);
  return points.length <= maxCodePoints ? clean : points.slice(0, maxCodePoints).join("");
}
