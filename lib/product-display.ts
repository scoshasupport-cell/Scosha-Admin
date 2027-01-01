/**
 * Presentation-only catalog cleanup. Does not mutate DB records.
 */

const MARKETPLACE_PREFIX =
  /^(?:amazon\.com\s*[|:]\s*|amazon\.com\s+|temu(?:\s+south africa)?\s*[-–—:]?\s*)/i

const TRAILING_MARKETPLACE = /\s*[|:-]\s*(?:clothing, shoes(?:\s*&\s*jewelry)?|fashion sneakers|loafers?\s*&\s*slip-ons)\s*$/i

export function cleanProductTitle(raw: string | null | undefined): string {
  let title = String(raw || "").trim()
  if (!title) return ""

  title = title.replace(MARKETPLACE_PREFIX, "")
  title = title.replace(TRAILING_MARKETPLACE, "")
  title = title.replace(/\bpupasita\s*/gi, "")
  title = title.replace(/\bAMA\b/gi, "")
  title = title.replace(/\s{2,}/g, " ").trim()

  // Drop leading punctuation left by stripping prefixes
  title = title.replace(/^[:|\-–—\s]+/, "").trim()
  return title || String(raw || "").trim()
}

/** Prefer in-stock, then dedupe by product id/handle. */
export function preferInStockUnique<T extends { id?: string | number; handle?: string; inStock?: boolean; stock?: number }>(
  products: T[],
  limit: number,
): T[] {
  const score = (p: T) => {
    if (p.inStock === true) return 2
    if (typeof p.stock === "number" && p.stock > 0) return 2
    if (p.inStock === false) return 0
    return 1
  }
  const sorted = [...products].sort((a, b) => score(b) - score(a))
  const seen = new Set<string>()
  const out: T[] = []
  for (const p of sorted) {
    const key = String(p.id ?? p.handle ?? "")
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(p)
    if (out.length >= limit) break
  }
  return out
}
