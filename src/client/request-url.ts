export function resolveRequestUrl(
  logical: string,
  base: string | undefined = (globalThis as { document?: { baseURI?: string } }).document?.baseURI,
): string {
  if (base === undefined) return logical
  try {
    const url = new URL(logical.replace(/^\/+/u, ''), base)
    return `${url.pathname}${url.search}`
  } catch {
    return logical
  }
}
