/** A one-line, human-readable message from anything thrown (SDK errors are not always Error instances). */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message.split("\n")[0];
  if (e && typeof e === "object") {
    const o = e as Record<string, unknown>;
    for (const k of ["shortMessage", "message", "reason", "error", "name"]) if (typeof o[k] === "string" && o[k]) return (o[k] as string).split("\n")[0];
    try {
      return JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 300);
    } catch {
      return "unknown error";
    }
  }
  return String(e);
}
