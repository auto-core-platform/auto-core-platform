import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')
const STOCK_DIRS = ['components/inventory', 'pages/inventory-counts', 'pages/stock-transfers']

function sourceFiles(dir: string): string[] {
  return readdirSync(join(SRC, dir)).flatMap((name) =>
    /\.tsx$/.test(name) && !/\.(test|spec)\.tsx$/.test(name) ? [join(SRC, dir, name)] : [],
  )
}

/** AUT-2560: a stock form with a number field must not let the browser show its own (foreign-language) bubble. */
describe('stock forms guard', () => {
  it('every <form> in a stock file that has a type="number" field sets noValidate', () => {
    const offenders = STOCK_DIRS.flatMap(sourceFiles).filter((path) => {
      const text = readFileSync(path, 'utf8')
      return text.includes('<form') && text.includes('type="number"') && !text.includes('noValidate')
    })
    expect(offenders.map((path) => path.replace(`${SRC}/`, ''))).toEqual([])
  })
})
