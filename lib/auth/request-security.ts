/** Browser-origin checks for state-changing routes. Non-browser clients still require authentication. */
export function isTrustedWriteRequest(request: Request): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) return true;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = request.headers.get("origin");
  if (origin === null) return true; // CLI or same-origin clients without an Origin header.
  return origin === new URL(request.url).origin;
}
export function assertTrustedWriteRequest(request: Request): void {
  if (!isTrustedWriteRequest(request)) throw new Error("FORBIDDEN");
}
