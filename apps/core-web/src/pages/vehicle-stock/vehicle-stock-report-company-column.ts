/** CSV column "Company"; only when the report rows name one (a business with several, AUT-3623). */
export function companyColumn(rows: { company_name?: string }[], label: string) {
  const shown = rows.some((row) => row.company_name)
  return {
    header: shown ? [label] : [],
    cell: (row: { company_name?: string }) => (shown ? [row.company_name ?? ''] : []),
  }
}
