import assert from "node:assert/strict"
import test from "node:test"
import {
  UNKNOWN_SWATCH_HEX,
  colorSwatchStyle,
  resolveColorHex,
  resolveColorSwatch,
} from "./color-swatch.ts"

test("maps common fashion color names", () => {
  assert.equal(resolveColorHex("Navy"), "#1B2A4A")
  assert.equal(resolveColorHex("Burgundy"), "#6D1A2A")
  assert.equal(resolveColorHex("Beige"), "#D8C3A5")
  assert.equal(resolveColorHex("Nude"), "#E3BC9A")
  assert.equal(resolveColorHex("Camel"), "#C19A6B")
  assert.equal(resolveColorHex("Khaki"), "#C3B091")
  assert.equal(resolveColorHex("Olive"), "#6B6B3A")
  assert.equal(resolveColorHex("Emerald"), "#1F8A5B")
  assert.equal(resolveColorHex("Mint"), "#98D4BB")
  assert.equal(resolveColorHex("Lilac"), "#C8A2C8")
  assert.equal(resolveColorHex("Mustard"), "#D4A017")
  assert.equal(resolveColorHex("Rose gold"), "#B76E79")
  assert.equal(resolveColorHex("Off-white"), "#F5F1E8")
  assert.equal(resolveColorHex("Charcoal"), "#36454F")
  assert.equal(resolveColorHex("Emerald green"), "#1F8A5B")
  assert.equal(resolveColorHex("Olive green"), "#6B6B3A")
})

test("applies light/dark modifiers", () => {
  const beige = resolveColorHex("Beige")
  const lightBeige = resolveColorHex("Light Beige")
  const gray = resolveColorHex("Gray")
  const darkGray = resolveColorHex("Dark gray")
  const paleGray = resolveColorHex("Pale gray Melange")
  assert.notEqual(lightBeige, beige)
  assert.notEqual(darkGray, gray)
  assert.notEqual(paleGray, gray)
  assert.equal(resolveColorHex("Dark Green"), "#2D5A34")
})

test("splits multi-color names into even swatches", () => {
  const blackNavy = resolveColorSwatch("Black and Navy")
  assert.deepEqual(blackNavy.colors, ["#1A1A1A", "#1B2A4A"])
  assert.match(blackNavy.background, /linear-gradient/)

  const amp = resolveColorSwatch("Black & Navy")
  assert.deepEqual(amp.colors, blackNavy.colors)

  const slash = resolveColorSwatch("White / Blue")
  assert.equal(slash.colors.length, 2)

  const hyphen = resolveColorSwatch("Orange-blue")
  assert.deepEqual(hyphen.colors, ["#E07A2F", "#2F5DAA"])

  const triple = resolveColorSwatch("Orange, pink and white")
  assert.equal(triple.colors.length, 3)
  assert.match(triple.background, /conic-gradient/)

  const adjacent = resolveColorSwatch("Brown white")
  assert.deepEqual(adjacent.colors, ["#6B3F2A", "#FFFFFF"])
})

test("uses a neutral or multicolor fallback for patterns and unknown names", () => {
  const floral = resolveColorSwatch("Floral")
  assert.equal(floral.source, "pattern")
  assert.ok(floral.colors.length >= 3)
  assert.notEqual(floral.primary.toUpperCase(), "#1A1A1A")
  assert.notEqual(floral.primary.toUpperCase(), "#111111")

  const leopard = resolveColorSwatch("Leopard")
  assert.equal(leopard.source, "pattern")

  const unknown = resolveColorSwatch("Zorblax")
  assert.equal(unknown.primary, UNKNOWN_SWATCH_HEX)
  assert.notEqual(unknown.primary.toUpperCase(), "#000000")
  assert.notEqual(unknown.primary.toUpperCase(), "#111111")
})

test("prefers the color name over placeholder or inconsistent hex values", () => {
  assert.equal(resolveColorHex("Emerald green", null), "#1F8A5B")
  assert.equal(resolveColorHex("Emerald green", "#111111"), "#1F8A5B")
  assert.equal(resolveColorHex("Navy", "#888888"), "#1B2A4A")
  assert.equal(resolveColorHex("Black and navy", "#000000"), "#1A1A1A")
  assert.equal(resolveColorSwatch("Black and navy", "#000000").colors.length, 2)
})

test("keeps an explicit hex when it is intentional and consistent", () => {
  assert.equal(resolveColorHex("Navy", "#1B2A4A"), "#1B2A4A")
  assert.equal(resolveColorHex("Black", "#000000"), "#000000")
  assert.equal(resolveColorHex("Custom dye lot", "#3A6B4F"), "#3A6B4F")
})

test("live catalog names resolve away from the black default", () => {
  const names = [
    "Black and navy",
    "White and blue",
    "Sage green",
    "Petrol blue",
    "C gray",
    "Dense Mesh Black",
    "Silver 5 5",
    "A Alice White",
    "Green series",
    "And Blue",
  ]
  for (const name of names) {
    const hex = resolveColorHex(name, null)
    assert.notEqual(hex.toUpperCase(), "#111111", name)
  }
  assert.equal(resolveColorHex("C gray"), "#8A8A8A")
  assert.equal(resolveColorHex("Dense Mesh Black"), "#1A1A1A")
  assert.equal(resolveColorHex("And Blue"), "#2F5DAA")
})

test("light swatches get a visible outline", () => {
  const style = colorSwatchStyle("White")
  assert.equal(style.background, "#FFFFFF")
  assert.ok(style.outline)
})
