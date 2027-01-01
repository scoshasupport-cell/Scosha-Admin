import type { CSSProperties } from "react"

/** Neutral fallback — never a misleading solid black. */
export const UNKNOWN_SWATCH_HEX = "#A39E96"

const PATTERN_SWATCH_COLORS = ["#C4B7A6", "#8A9A7B", "#C9A27A", "#7D8EA3"] as const

const PLACEHOLDER_HEXES = new Set([
  "#111",
  "#111111",
  "#888",
  "#888888",
  "#999",
  "#999999",
])

const FILLER_WORDS = new Set([
  "series",
  "melange",
  "melangé",
  "mélange",
  "mesh",
  "dense",
  "corduroy",
  "fabric",
  "colour",
  "color",
  "tone",
  "shade",
  "solid",
  "plain",
  "the",
  "a",
  "an",
  "and",
  "with",
])

const PATTERN_RE =
  /\b(floral|leopard|animal|striped?|stripes|plaid|check(?:ed|s)?|print(?:ed)?|multicolou?r|multi[\s-]?colou?r|rainbow|camouflage|camo|abstract|geometric|tie[\s-]?dye|marble|snake|zebra|polka|paisley|tropical|graphic|pattern(?:ed)?|assorted)\b/i

const LIGHT_MODIFIERS = new Set(["light", "pale", "pastel", "soft", "baby", "powder", "faded"])
const DARK_MODIFIERS = new Set(["dark", "deep", "midnight"])
const MUTED_MODIFIERS = new Set(["dusty", "muted", "dirty"])
const BRIGHT_MODIFIERS = new Set(["bright", "vivid", "hot", "neon"])

/** Longest keys first so "navy blue" wins over "navy" / "blue". */
const COLOR_HEX: Record<string, string> = {
  "navy blue": "#1B2A4A",
  "olive green": "#6B6B3A",
  "sage green": "#9CAF88",
  "army green": "#4B5320",
  "forest green": "#2D5A34",
  "emerald green": "#1F8A5B",
  "matcha green": "#8BA86A",
  "petrol blue": "#1F4E5F",
  "teal blue": "#2A6F7F",
  "lake blue": "#3A7CA5",
  "sky blue": "#7EB6D9",
  "royal blue": "#2B4C9B",
  "baby blue": "#A7C7E7",
  "powder blue": "#B0C4DE",
  "coral red": "#E05A4F",
  "rose gold": "#B76E79",
  "off white": "#F5F1E8",
  "offwhite": "#F5F1E8",
  "milky white": "#F7F4EF",
  "cream white": "#F8F1E3",
  "ivory beige": "#E8DCC8",
  "alice white": "#F0F8FF",
  "alice blue": "#F0F8FF",
  "ash gray": "#B2BEB5",
  "ash grey": "#B2BEB5",
  "dark gray": "#4A4A4A",
  "dark grey": "#4A4A4A",
  "light gray": "#C8C8C8",
  "light grey": "#C8C8C8",
  "light beige": "#E6D3B3",
  "dark brown": "#4A2C1A",
  "dark green": "#2D5A34",
  "rust orange": "#C45C26",
  "papaya orange": "#FF8C69",
  "hot pink": "#E75480",
  "dusty pink": "#D4A5A5",
  "dusty rose": "#C9A0A0",
  black: "#1A1A1A",
  white: "#FFFFFF",
  ivory: "#FFFFF0",
  cream: "#FFF8E7",
  beige: "#D8C3A5",
  nude: "#E3BC9A",
  camel: "#C19A6B",
  khaki: "#C3B091",
  tan: "#D2B48C",
  taupe: "#8B7D6B",
  brown: "#6B3F2A",
  chocolate: "#4E2A1E",
  coffee: "#6F4E37",
  mocha: "#6F4E37",
  navy: "#1B2A4A",
  blue: "#2F5DAA",
  denim: "#3B5B7A",
  petrol: "#1F4E5F",
  teal: "#2A6F7F",
  cyan: "#3AA8B5",
  aqua: "#5FBFB5",
  turquoise: "#40B5AD",
  red: "#C0392B",
  burgundy: "#6D1A2A",
  wine: "#722F37",
  maroon: "#6B1D2A",
  coral: "#E07A5F",
  pink: "#E8A0B5",
  rose: "#C97B84",
  blush: "#E8C4C4",
  fuchsia: "#C73B8A",
  magenta: "#C2185B",
  purple: "#6B3FA0",
  lilac: "#C8A2C8",
  lavender: "#B7A4D6",
  violet: "#7F5AA2",
  mauve: "#B784A7",
  green: "#3D7A4A",
  olive: "#6B6B3A",
  sage: "#9CAF88",
  emerald: "#1F8A5B",
  forest: "#2D5A34",
  army: "#4B5320",
  mint: "#98D4BB",
  matcha: "#8BA86A",
  lime: "#8FBF3F",
  yellow: "#E6C34A",
  mustard: "#D4A017",
  gold: "#C5A46E",
  orange: "#E07A2F",
  rust: "#B7410E",
  apricot: "#FBCEB1",
  papaya: "#FF8C69",
  peach: "#F2B8A0",
  gray: "#8A8A8A",
  grey: "#8A8A8A",
  charcoal: "#36454F",
  silver: "#C0C0C0",
  ash: "#B2BEB5",
  slate: "#708090",
  graphite: "#4A4A4A",
  champagne: "#F3E5C3",
  bronze: "#8C6239",
  copper: "#B87333",
  clear: "#F4F1EA",
  natural: "#E6D5B8",
}

const COLOR_KEYS = Object.keys(COLOR_HEX).sort((a, b) => b.length - a.length)

export type ResolvedColorSwatch = {
  colors: string[]
  background: string
  primary: string
  source: "name" | "hex" | "pattern" | "fallback"
}

function clampByte(n: number) {
  return Math.max(0, Math.min(255, Math.round(n)))
}

function hexToRgb(hex: string): [number, number, number] | null {
  const normalized = normalizeHex(hex)
  if (!normalized) return null
  const n = normalized.slice(1)
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)]
}

function rgbToHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((v) => clampByte(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase()
}

export function normalizeHex(value?: string | null): string | null {
  if (!value) return null
  const raw = String(value).trim()
  const match = raw.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (!match) return null
  let hex = match[1]
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("")
  return `#${hex.toUpperCase()}`
}

function mixHex(hex: string, target: [number, number, number], amount: number) {
  const rgb = hexToRgb(hex)
  if (!rgb) return hex
  return rgbToHex(
    rgb[0] + (target[0] - rgb[0]) * amount,
    rgb[1] + (target[1] - rgb[1]) * amount,
    rgb[2] + (target[2] - rgb[2]) * amount,
  )
}

function applyModifier(hex: string, modifier: string) {
  if (LIGHT_MODIFIERS.has(modifier)) return mixHex(hex, [255, 255, 255], 0.38)
  if (DARK_MODIFIERS.has(modifier)) return mixHex(hex, [0, 0, 0], 0.38)
  if (MUTED_MODIFIERS.has(modifier)) return mixHex(hex, [160, 150, 140], 0.28)
  if (BRIGHT_MODIFIERS.has(modifier)) return mixHex(hex, [255, 255, 255], 0.08)
  return hex
}

function colorDistance(a: string, b: string) {
  const ra = hexToRgb(a)
  const rb = hexToRgb(b)
  if (!ra || !rb) return Number.POSITIVE_INFINITY
  return Math.hypot(ra[0] - rb[0], ra[1] - rb[1], ra[2] - rb[2])
}

function isPlaceholderHex(hex: string, name: string) {
  if (PLACEHOLDER_HEXES.has(hex.toLowerCase()) || PLACEHOLDER_HEXES.has(hex)) return true
  const lower = hex.toLowerCase()
  if ((lower === "#000" || lower === "#000000") && !/\bblack\b/i.test(name)) return true
  return false
}

function normalizeName(name: string) {
  return name
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9,\-\s]/g, " ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function stripFillers(name: string) {
  return name
    .split(" ")
    .filter((word) => word && !FILLER_WORDS.has(word) && !/^\d+$/.test(word))
    .join(" ")
    .trim()
}

function lookupExact(phrase: string): string | null {
  return COLOR_HEX[phrase] || null
}

function resolveSinglePhrase(phrase: string): string | null {
  const cleaned = stripFillers(phrase)
  if (!cleaned) return null
  const exact = lookupExact(cleaned)
  if (exact) return exact

  const words = cleaned.split(" ")
  if (words.length >= 2) {
    const modifier = words[0]
    const rest = words.slice(1).join(" ")
    const base = lookupExact(rest) || resolveFromTokens(rest)
    if (
      base &&
      (LIGHT_MODIFIERS.has(modifier) ||
        DARK_MODIFIERS.has(modifier) ||
        MUTED_MODIFIERS.has(modifier) ||
        BRIGHT_MODIFIERS.has(modifier))
    ) {
      return applyModifier(base, modifier)
    }
  }

  return resolveFromTokens(cleaned)
}

function resolveFromTokens(phrase: string): string | null {
  const words = phrase.split(" ").filter(Boolean)
  if (!words.length) return null

  for (let len = Math.min(words.length, 3); len >= 1; len--) {
    for (let i = 0; i <= words.length - len; i++) {
      const slice = words.slice(i, i + len).join(" ")
      const hex = lookupExact(slice)
      if (hex) {
        const modifier = i > 0 ? words[i - 1] : ""
        if (
          modifier &&
          (LIGHT_MODIFIERS.has(modifier) ||
            DARK_MODIFIERS.has(modifier) ||
            MUTED_MODIFIERS.has(modifier) ||
            BRIGHT_MODIFIERS.has(modifier))
        ) {
          return applyModifier(hex, modifier)
        }
        return hex
      }
    }
  }
  return null
}

function extractSequentialColors(phrase: string): string[] {
  const words = stripFillers(phrase).split(" ").filter(Boolean)
  const found: string[] = []
  let i = 0
  while (i < words.length) {
    let matched = false
    for (let len = Math.min(3, words.length - i); len >= 1; len--) {
      const slice = words.slice(i, i + len).join(" ")
      const hex = lookupExact(slice)
      if (hex) {
        const modifier = i > 0 ? words[i - 1] : ""
        const color =
          modifier &&
          (LIGHT_MODIFIERS.has(modifier) ||
            DARK_MODIFIERS.has(modifier) ||
            MUTED_MODIFIERS.has(modifier) ||
            BRIGHT_MODIFIERS.has(modifier))
            ? applyModifier(hex, modifier)
            : hex
        found.push(color)
        i += len
        matched = true
        break
      }
    }
    if (!matched) i += 1
  }
  return found
}

function splitColorParts(name: string): string[] {
  return name
    .split(/\s*(?:,|\/|\+|\band\b|\bwith\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean)
}

function uniqueColors(colors: string[]) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const color of colors) {
    const key = color.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(color)
  }
  return out
}

export function swatchBackground(colors: string[]): string {
  if (colors.length <= 1) return colors[0] || UNKNOWN_SWATCH_HEX
  if (colors.length === 2) {
    return `linear-gradient(135deg, ${colors[0]} 50%, ${colors[1]} 50%)`
  }
  const slice = 100 / colors.length
  const stops = colors
    .map((color, i) => `${color} ${i * slice}% ${(i + 1) * slice}%`)
    .join(", ")
  return `conic-gradient(${stops})`
}

function isLightHex(hex: string) {
  const rgb = hexToRgb(hex)
  if (!rgb) return false
  const [r, g, b] = rgb
  return (r * 299 + g * 587 + b * 114) / 1000 > 210
}

function deriveFromName(name: string): { colors: string[]; source: ResolvedColorSwatch["source"] } {
  const normalized = normalizeName(name)
  if (!normalized) return { colors: [UNKNOWN_SWATCH_HEX], source: "fallback" }

  if (PATTERN_RE.test(normalized) && !resolveSinglePhrase(normalized)) {
    return { colors: [...PATTERN_SWATCH_COLORS], source: "pattern" }
  }

  const parts = splitColorParts(normalized)
  if (parts.length > 1) {
    const resolved = uniqueColors(
      parts
        .map((part) => resolveSinglePhrase(part))
        .filter((hex): hex is string => Boolean(hex)),
    )
    if (resolved.length >= 2) return { colors: resolved, source: "name" }
    if (resolved.length === 1) return { colors: resolved, source: "name" }
  }

  const cleaned = stripFillers(normalized)
  const dictionaryHit = lookupExact(cleaned)
  if (dictionaryHit) return { colors: [dictionaryHit], source: "name" }

  const sequential = uniqueColors(extractSequentialColors(normalized))
  if (sequential.length >= 2) return { colors: sequential, source: "name" }

  const exact = resolveSinglePhrase(normalized)
  if (exact) return { colors: [exact], source: "name" }
  if (sequential.length === 1) return { colors: sequential, source: "name" }

  if (PATTERN_RE.test(normalized)) {
    return { colors: [...PATTERN_SWATCH_COLORS], source: "pattern" }
  }

  return { colors: [UNKNOWN_SWATCH_HEX], source: "fallback" }
}

function hexLooksConsistent(hex: string, derived: string[]) {
  return derived.some((color) => colorDistance(hex, color) <= 90)
}

export function resolveColorSwatch(name?: string | null, hex?: string | null): ResolvedColorSwatch {
  const colorName = String(name || "").trim()
  const derived = deriveFromName(colorName)
  const explicit = normalizeHex(hex)

  if (explicit && !isPlaceholderHex(explicit, colorName)) {
    const nameKnown = derived.source === "name"
    if (!nameKnown) {
      return {
        colors: [explicit],
        background: explicit,
        primary: explicit,
        source: "hex",
      }
    }
    if (derived.colors.length === 1 && hexLooksConsistent(explicit, derived.colors)) {
      return {
        colors: [explicit],
        background: explicit,
        primary: explicit,
        source: "hex",
      }
    }
  }

  return {
    colors: derived.colors,
    background: swatchBackground(derived.colors),
    primary: derived.colors[0] || UNKNOWN_SWATCH_HEX,
    source: derived.source,
  }
}

export function resolveColorHex(name?: string | null, hex?: string | null): string {
  return resolveColorSwatch(name, hex).primary
}

export function colorSwatchStyle(name?: string | null, hex?: string | null): CSSProperties {
  const swatch = resolveColorSwatch(name, hex)
  const style: CSSProperties = { background: swatch.background }
  if (swatch.colors.every(isLightHex)) {
    style.outline = "1px solid rgba(26, 26, 26, 0.16)"
    style.outlineOffset = "-1px"
  }
  return style
}
