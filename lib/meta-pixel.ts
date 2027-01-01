/**
 * Meta Pixel (browser) helpers.
 *
 * Catalog match rate: feed `item_group_id` is the product id (e.g. "327").
 * Events use content_type "product_group" + those ids so Pixel matches both
 * SKU rows and p-{id} fallback rows in the catalog.
 */

export type MetaPixelEvent =
  | "PageView"
  | "ViewContent"
  | "AddToCart"
  | "InitiateCheckout"
  | "Purchase"

type Fbq = {
  (...args: unknown[]): void
  callMethod?: (...args: unknown[]) => void
  queue?: unknown[]
  loaded?: boolean
  version?: string
  push?: (...args: unknown[]) => void
}

declare global {
  interface Window {
    fbq?: Fbq
    _fbq?: Fbq
  }
}

export function getMetaPixelId(): string {
  return String(process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim()
}

/** Matches feed item_group_id (product primary key as string). */
export function metaItemGroupId(productId?: string | number | null): string {
  if (productId == null || String(productId).trim() === "") return ""
  return String(productId).trim()
}

/** Same retailer id rules as backend metaFeed.service.js (variant `id` column). */
export function metaRetailerId(opts: {
  sku?: string | null
  variantId?: string | number | null
  productId?: string | number | null
}): string {
  const sku = String(opts.sku || "").trim()
  if (sku) return sku.slice(0, 100)
  if (opts.variantId != null && String(opts.variantId) !== "") {
    return `v-${opts.variantId}`
  }
  if (opts.productId != null && String(opts.productId) !== "") {
    return `p-${opts.productId}`
  }
  return ""
}

export function trackMeta(
  event: MetaPixelEvent,
  params?: Record<string, unknown>,
  eventId?: string,
): void {
  if (typeof window === "undefined") return
  if (!getMetaPixelId()) return
  if (typeof window.fbq !== "function") return
  if (eventId) {
    window.fbq("track", event, params || {}, { eventID: eventId })
  } else {
    window.fbq("track", event, params || {})
  }
}

function uniqueIds(ids: Array<string | number | null | undefined>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of ids) {
    const id = metaItemGroupId(raw)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function trackViewContent(input: {
  productId: string | number
  contentName?: string
  value?: number
  currency?: string
}): void {
  const content_ids = uniqueIds([input.productId])
  if (!content_ids.length) return
  trackMeta("ViewContent", {
    content_ids,
    content_type: "product_group",
    content_name: input.contentName,
    value: input.value,
    currency: input.currency || "USD",
  })
}

export function trackAddToCart(input: {
  productId: string | number
  contentName?: string
  value?: number
  currency?: string
  quantity?: number
}): void {
  const content_ids = uniqueIds([input.productId])
  if (!content_ids.length) return
  trackMeta("AddToCart", {
    content_ids,
    content_type: "product_group",
    content_name: input.contentName,
    value: input.value,
    currency: input.currency || "USD",
    contents: [
      {
        id: content_ids[0],
        quantity: input.quantity ?? 1,
      },
    ],
  })
}

export function trackInitiateCheckout(input: {
  productIds: Array<string | number | null | undefined>
  value?: number
  currency?: string
  numItems?: number
}): void {
  trackMeta("InitiateCheckout", {
    content_ids: uniqueIds(input.productIds),
    content_type: "product_group",
    value: input.value,
    currency: input.currency || "USD",
    num_items: input.numItems,
  })
}

export function trackPurchase(input: {
  productIds: Array<string | number | null | undefined>
  value: number
  currency?: string
  orderId?: string
  numItems?: number
}): void {
  const content_ids = uniqueIds(input.productIds)
  trackMeta(
    "Purchase",
    {
      content_ids,
      content_type: "product_group",
      value: input.value,
      currency: input.currency || "USD",
      num_items: input.numItems,
    },
    input.orderId ? `purchase_${input.orderId}` : undefined,
  )
}
