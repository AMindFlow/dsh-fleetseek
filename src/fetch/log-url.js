// SRH-009 (#270): fetchLog 专用 URL 凭据闸；不复用会丢失 path/query 的通用日志文本清理。
const COMPACT_SENSITIVE = new Set([
  "apikey", "accesstoken", "refreshtoken", "idtoken", "clientsecret", "sessionid",
]);
const SENSITIVE_WORDS = new Set([
  "key", "token", "secret", "sig", "signature", "auth", "authorization",
  "password", "passwd", "session", "sessionid", "ticket", "credential",
]);

function sensitiveName(rawName) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawName.replace(/\+/g, " "));
  } catch {
    decoded = rawName;
  }
  // Split ASCII camelCase before folding; punctuation separators already have equivalent boundaries.
  const words = decoded
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const compact = words.join("");
  return COMPACT_SENSITIVE.has(compact) || words.some((word) => SENSITIVE_WORDS.has(word));
}

/** Return the URL with userinfo, fragment, and sensitive query values removed; invalid input is null. */
export function sanitizeFetchLogUrl(input) {
  if (typeof input !== "string" || input.trim() === "") return null;
  try {
    const parsed = new URL(input);
    if (!parsed.hostname || !parsed.protocol) return null;
    // Keep the original path/query spelling and order; use parsed authority to remove userinfo safely.
    const match = input.match(/^[a-zA-Z][a-zA-Z\d+.-]*:\/\/[^/?#]*([^?#]*)(\?[^#]*)?(?:#.*)?$/s);
    if (!match) return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
    const path = match[1] || "/";
    const rawQuery = match[2] ?? "";
    const query = rawQuery === "?" ? "?" : rawQuery ? `?${rawQuery.slice(1).split("&").map((part) => {
      const eq = part.indexOf("=");
      const name = eq < 0 ? part : part.slice(0, eq);
      return sensitiveName(name) ? `${name}=***` : part;
    }).join("&")}` : "";
    return `${parsed.protocol}//${parsed.host}${path}${query}`;
  } catch {
    return null;
  }
}
