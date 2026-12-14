/** "SKU · text", or just the text when the request carries no part number (AUT-2309). */
export function partRequestLabel(itemNo: string | null | undefined, description: string): string {
  const sku = itemNo?.trim()
  return sku ? `${sku} · ${description}` : description
}
