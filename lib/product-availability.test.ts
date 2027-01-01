import assert from "node:assert/strict"
import test from "node:test"
import {
  availableProductColors,
  colorIsAvailable,
  variantIsAvailable,
  visibleProductColors,
} from "./utils.ts"

const colors = [
  { name: "Blue" },
  { name: "Silver" },
  { name: "Dark brown" },
  { name: "Default" },
]

const variants = [
  { colorName: "Blue", inStock: true, stock: 1 },
  { colorName: "Silver", inStock: false, stock: 0 },
  { colorName: "Dark brown", inStock: true, stock: 2 },
  { colorName: "Dark brown", inStock: false, stock: 0 },
]

test("variant availability requires stock above zero", () => {
  assert.equal(variantIsAvailable({ inStock: true, stock: 1 }), true)
  assert.equal(variantIsAvailable({ inStock: true, stock: 0 }), false)
  assert.equal(variantIsAvailable({ inStock: false, stock: 3 }), false)
})

test("a color stays available if any size of that color is in stock", () => {
  assert.equal(colorIsAvailable("Dark brown", variants), true)
  assert.equal(colorIsAvailable("Silver", variants), false)
  assert.equal(colorIsAvailable("Blue", variants), true)
})

test("availableProductColors hides sold-out and placeholder colors", () => {
  assert.deepEqual(
    visibleProductColors(colors).map((c) => c.name),
    ["Blue", "Silver", "Dark brown"],
  )
  assert.deepEqual(
    availableProductColors(colors, variants).map((c) => c.name),
    ["Blue", "Dark brown"],
  )
})

test("products with no in-stock colors return an empty swatch list", () => {
  const soldOut = [
    { colorName: "Blue", inStock: false, stock: 0 },
    { colorName: "Silver", inStock: false, stock: 0 },
  ]
  assert.deepEqual(availableProductColors(colors, soldOut, false), [])
})
