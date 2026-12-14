interface PricedLine {
  unitPrice: number
  /** The order line had no purchase price (EK fehlt): a price must be typed in. */
  priceMissing?: boolean
}

export function needsUnitPrice(line: PricedLine): boolean {
  return line.priceMissing === true && !(line.unitPrice > 0)
}

export function hasUnpricedLine(lines: readonly PricedLine[]): boolean {
  return lines.some(needsUnitPrice)
}
