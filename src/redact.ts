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

/** True when the string looks like an absolute POSIX or Windows filesystem path. */
export function isAbsoluteLocalPath(path: string): boolean {
  return (
    path.startsWith("/") ||
    (path.length > 1 && path[1] === ":" && (path[2] === "\\" || path[2] === "/"))
  );
}

/** Redact an absolute local path; relative paths and placeholders pass through unchanged. */
export function redactAbsolutePath(path: string): string {
  return isAbsoluteLocalPath(path) ? REDACTED_PATH : path;
}

/** Redact absolute-path-like sequences embedded inside diagnostic text. */
export function redactPathsInText(text: string): string {
  return text
    .replace(/(^|[\s([{:;,"'])((?:\/[A-Za-z0-9._-]+){2,})(?=$|[\s)\]}:;,"'])/g, "$1[REDACTED_PATH]")
    .replace(/\b[A-Za-z]:\\[A-Za-z0-9._-]+(?:\\[A-Za-z0-9._-]+)+\b/g, "[REDACTED_PATH]");
}
