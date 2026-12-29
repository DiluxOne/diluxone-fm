// A settings save sends back the revision it read (#597): the tests that drive POST /api/settings for another reason
// add the store's current one to a JSON object body that has none, and leave every other body as it is.
type Revisioned = { rev(): number };

export function withRev<T extends string | unknown>(method: string, url: string, body: T, store: Revisioned): T | string {
  if (method !== "POST" || url.split("?")[0] !== "/api/settings" || body === undefined) return body;
  let value: unknown = body;
  if (typeof body === "string") {
    try {
      value = JSON.parse(body);
    } catch {
      return body;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || "rev" in (value as object)) return body;
  const out = { ...(value as object), rev: store.rev() };
  return typeof body === "string" ? JSON.stringify(out) : (out as T);
}
