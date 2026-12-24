const recent = new Map<string, number>();
const endpoint =
  (import.meta.env.VITE_RANK_API_BASE ?? "/api/rank").replace(/\/$/, "") +
  "/v1/client-errors";
type Category = "script" | "render" | "promise" | "api" | "resource";

export function reportError(kind: Category, cause: unknown) {
  const name = cause instanceof Error ? cause.name : String(cause ?? "");
  const code =
    /^(?:[0-9]{3}|network|TypeError|Error|SyntaxError|ReferenceError|RangeError)$/.test(
      name,
    )
      ? name
      : "unknown";
  const now = Date.now();
  for (const [key, t] of recent) if (now - t >= 60000) recent.delete(key);
  if (recent.size >= 10 || recent.has(kind + code)) return;
  recent.set(kind + code, now);
  const csrf = document.cookie.match(/(?:^|; *)aisle_csrf=([^;]+)/)?.[1];
  const version = String(import.meta.env.VITE_RELEASE || "local")
    .replace(/[^\w.-]/g, "_")
    .slice(0, 48);
  void fetch(endpoint, {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
      "X-Aisle-App": "web",
      ...(csrf ? { "X-Aisle-CSRF": csrf } : {}),
    },
    body: JSON.stringify({ kind, code, version }),
  }).catch(() => {});
}

export function installDiagnostics() {
  window.addEventListener(
    "error",
    (e: Event) => {
      if (e instanceof ErrorEvent) reportError("script", e.error);
      else if (
        e.target instanceof HTMLScriptElement ||
        e.target instanceof HTMLLinkElement
      )
        reportError("resource", null);
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) =>
    reportError("promise", e.reason),
  );
}
