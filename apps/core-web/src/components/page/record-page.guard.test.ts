import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')

/**
 * Pages that still build their own record header. Shrink only: convert the page to `RecordPage` and delete its line.
 * A new page never goes in here. How to convert: docs/internal/03-Component-Specs/record-page.md
 */
const OWN_FRAME = [
  'pages/customers/CustomerDetail.tsx',
  'pages/sales-orders/SalesOrderCreate.tsx',
  'pages/sales-orders/SalesOrderDetail.tsx',
  'pages/vehicle-orders/VehicleOrderPage.tsx',
  'pages/vehicle-stock/VehicleListingEditorPage.tsx',
  'pages/vehicle-stock/VehiclePurchasePage.tsx',
  'pages/vehicle-stock/stock-detail-header.tsx',
  'pages/vendors/VendorDetail.tsx',
  'pages/workshop/WorkshopOrderDetails.tsx',
  'pages/workshop/components/WorkshopOrderHeader.tsx',
]
/** Back button beside the title, but no record behind it. */
const NOT_A_RECORD = ['pages/settings-page-content.tsx']

function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return pageFiles(path)
    return name.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(name) ? [path] : []
  })
}

const hasOwnFrame = (text: string) => /<DocumentPageLayout\b/.test(text) || (/<PageHeader\b/.test(text) && /\bleading=/.test(text))

describe('record page guard', () => {
  it('a page that shows a record uses RecordPage instead of its own header and layout', () => {
    const found = pageFiles(join(SRC, 'pages'))
      .filter((path) => hasOwnFrame(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path).replaceAll('\\', '/'))
      .filter((path) => !NOT_A_RECORD.includes(path))
      .sort()

    expect(found).toEqual([...OWN_FRAME].sort())
  })
})
