/** Input ids of one mapping row, shared by the table and the phone cards; links use them as the URL hash. */
export function mappingInputIds(row: { key: string; taxMode: string; taxRate: string }) {
  const rowKey = `${row.key}:${row.taxMode}:${row.taxRate}`
  return { revenue: `mapping-rev-${rowKey}`, buKey: `mapping-bu-${rowKey}` }
}
