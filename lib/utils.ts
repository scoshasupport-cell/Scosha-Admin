import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Placeholder color names imported from catalog — never show as a swatch. */
export function isPlaceholderColorName(name?: string | null) {
  return !name || /^(default|standard|one\s*color|n\/?a|none)$/i.test(String(name).trim())
}

export function visibleProductColors<T extends { name: string }>(colors?: T[] | null): T[] {
  return (colors || []).filter((c) => !isPlaceholderColorName(c.name))
}

type StockLike = {
  colorName?: string | null
  inStock?: boolean
  stock?: number
}

/** A variant is available when it is active stock: inStock and quantity above 0. */
export function variantIsAvailable(variant?: StockLike | null) {
  if (!variant) return false
  if (typeof variant.stock === "number") return variant.stock > 0 && variant.inStock !== false
  return Boolean(variant.inStock)
}

/** A color is available when at least one of its variants still has stock. */
export function colorIsAvailable(
  colorName: string,
  variants?: StockLike[] | null,
  productInStock?: boolean,
) {
  const list = variants || []
  if (!list.length) return productInStock !== false
  const matches = list.filter((v) => !v.colorName || v.colorName === colorName)
  if (!matches.length) return false
  return matches.some(variantIsAvailable)
}

/** Visible swatches whose color still has at least one in-stock variant. */
export function availableProductColors<T extends { name: string }>(
  colors: T[] | null | undefined,
  variants?: StockLike[] | null,
  productInStock?: boolean,
): T[] {
  return visibleProductColors(colors).filter((c) =>
    colorIsAvailable(c.name, variants, productInStock),
  )
}
