/**
 * Shared local-path redaction used by the harness snapshot/Card surfaces and the
 * A2A Agent Card generator. Outside development mode the harness must not hand
 * absolute local paths to the model (same rule as harness.status(): keep
 * filesystem topology out of model-visible governance output).
 *
 * Single canonical implementation — AsfdkHarness.redactPath()/redactPathInString()
 * and createA2AAgentCard() (exposePaths option) all delegate here so the
 * redaction format ([REDACTED_PATH]) stays identical across every ASFDK surface.
 */
export const REDACTED_PATH = "[REDACTED_PATH]";

/** True when the string looks like an absolute local filesystem path (POSIX, Windows drive, or UNC). */
export function isAbsoluteLocalPath(path: string): boolean {
  return (
    path.startsWith("/") ||
    path.startsWith("\\\\") || // UNC: \\server\share\...
    (path.length > 1 && path[1] === ":" && (path[2] === "\\" || path[2] === "/"))
  );
}

/** Redact an absolute local path; relative paths and placeholders pass through unchanged. */
export function redactAbsolutePath(path: string): string {
  return isAbsoluteLocalPath(path) ? REDACTED_PATH : path;
}

/** Preserve sentence/diagnostic punctuation after an unquoted path token. */
function redactUnquotedPath(candidate: string): string {
  const trailing = /[.,;:!?)\]}]+$/.exec(candidate)?.[0] ?? "";
  return candidate.length > trailing.length ? `${REDACTED_PATH}${trailing}` : candidate;
}

/** Redact absolute-path-like sequences embedded inside diagnostic text. */
export function redactPathsInText(text: string): string {
  return (
    text
      // Quoted absolute paths may contain spaces — redact the full path inside
      // the quotes ('/home/Jane Doe/.otoi', "C:\Users\Jane Doe\.otoi", UNC).
      .replace(/(['"])(\/[^'"]*|[A-Za-z]:[\\/][^'"]*|\\\\[^'"]*)\1/g, (match, quote: string, candidate: string) =>
        isAbsoluteLocalPath(candidate.trim()) ? `${quote}${REDACTED_PATH}${quote}` : match,
      )
      // UNC paths in unquoted text. Components accept valid filename characters
      // such as '+', '@', and Unicode, not only ASCII word/dash/dot characters.
      .replace(/\\\\[^\s\\/:*?"<>|]+(?:\\[^\s\\/:*?"<>|]+)+/g, redactUnquotedPath)
      // Match URLs first so their path-shaped suffixes survive untouched. POSIX
      // paths accept the same broad component alphabet and assignment delimiters
      // such as `path=/home/alice/.otoi`.
      .replace(
        /https?:\/\/[^\s]+|(^|[\s([{:;,"'=])((?:\/[^\s/]+)+)/g,
        (match, prefix: string | undefined, candidate: string | undefined) =>
          candidate === undefined ? match : `${prefix ?? ""}${redactUnquotedPath(candidate)}`,
      )
      // Windows drive paths with one or more components (C:\tmp, C:\Users\x+y).
      .replace(/\b[A-Za-z]:\\[^\s\\/:*?"<>|]+(?:\\[^\s\\/:*?"<>|]+)*/g, redactUnquotedPath)
  );
}
