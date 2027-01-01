import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ProductDetailClient } from "@/components/product/product-detail-client"

interface ProductPageProps {
  params: Promise<{ handle: string }>
}

function titleFromHandle(handle: string): string {
  return handle
    .replace(/-(ama|pup|sco)-[a-z]+-\d+\s*$/i, "")
    .replace(/-/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
}

function apiBase(): string {
  // Prefer direct backend for RSC metadata (avoid looping through the Next rewrite).
  const direct = (
    process.env.META_FEED_API_URL ||
    process.env.INTERNAL_API_URL ||
    process.env.NEXT_PUBLIC_API_PROXY ||
    ""
  ).replace(/\/$/, "")
  if (direct) return direct
  return "http://127.0.0.1:5000"
}

async function fetchProductName(handle: string): Promise<string | null> {
  try {
    const res = await fetch(`${apiBase()}/api/v1/products/${encodeURIComponent(handle)}`, {
      next: { revalidate: 60 },
    })
    if (res.status === 404) return null
    if (!res.ok) return titleFromHandle(handle)
    const json = (await res.json()) as { data?: { name?: string; slug?: string } }
    return json.data?.name || json.data?.slug || titleFromHandle(handle)
  } catch {
    return titleFromHandle(handle)
  }
}

export async function generateMetadata({
  params,
}: ProductPageProps): Promise<Metadata> {
  const { handle } = await params
  const name = await fetchProductName(handle)
  if (!name) {
    return { title: "Product not found | Scosha", robots: { index: false, follow: false } }
  }
  return {
    title: `${name} | Scosha`,
  }
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { handle } = await params
  const name = await fetchProductName(handle)
  if (name === null) notFound()
  return <ProductDetailClient handle={handle} />
}
