interface PackageLineFields {
  type?: string
  itemNo?: string
  packageVersionId?: string | null
}

/**
 * AUT-4066: a text item of a labor package is informational and never priced, so its 0 is not a missing price.
 * Same rule as the server's estimate check (`isPackageTextLine`).
 */
export function isPackageTextLine(line: PackageLineFields): boolean {
  return line.type === 'FEE' && line.itemNo === 'TEXT' && Boolean(line.packageVersionId)
}
