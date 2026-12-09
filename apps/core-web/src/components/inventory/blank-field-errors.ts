/** Trims the SKU and name and flags the ones left empty (whitespace-only input). */
export function trimInventoryTextFields(values: { sku: string; name: string }) {
  const sku = values.sku.trim()
  const name = values.name.trim()
  return { sku, name, errors: { sku: sku === '', name: name === '' } }
}
