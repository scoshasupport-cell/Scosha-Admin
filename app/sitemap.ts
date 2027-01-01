import type { MetadataRoute } from "next"

const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://scosha.shop").replace(/\/$/, "")

const STATIC_PATHS = [
  "",
  "/shop",
  "/about",
  "/contact",
  "/gifts",
  "/loyalty",
  "/giveaways",
  "/skincare",
  "/electronics",
  "/policies/privacy",
  "/policies/terms",
  "/policies/shipping",
  "/policies/returns",
]

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = STATIC_PATHS.map((path) => ({
    url: `${siteUrl}${path || "/"}`,
    changeFrequency: path === "" || path === "/shop" ? "daily" : "weekly",
    priority: path === "" ? 1 : path === "/shop" ? 0.9 : 0.5,
  }))

  let productEntries: MetadataRoute.Sitemap = []
  try {
    const apiBase = (process.env.NEXT_PUBLIC_API_PROXY || "http://127.0.0.1:5000").replace(/\/$/, "")
    const res = await fetch(`${apiBase}/api/v1/products?limit=200&page=1`, {
      next: { revalidate: 3600 },
    })
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{ slug?: string; updatedAt?: string }>
      }
      productEntries = (json.data || [])
        .filter((p) => p.slug)
        .map((p) => ({
          url: `${siteUrl}/product/${p.slug}`,
          lastModified: p.updatedAt ? new Date(p.updatedAt) : undefined,
          changeFrequency: "weekly" as const,
          priority: 0.7,
        }))
    }
  } catch {
    /* sitemap still returns static URLs if API unreachable at build/request time */
  }

  return [...staticEntries, ...productEntries]
}
