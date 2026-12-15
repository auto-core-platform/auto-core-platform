import { describe, expect, it } from 'vitest'
import { safeReturnPath } from './safe-return-path'

const ORIGIN = 'https://app.example'

describe('safeReturnPath', () => {
    it.each(['/\\evil.example', '/\t/evil.example', '/\n/evil.example', '//evil.example', 'https://evil.example', '', null])(
        'rejects %j',
        value => expect(safeReturnPath(value, ORIGIN)).toBeUndefined(),
    )

    it('keeps a valid in-app path with query', () => {
        expect(safeReturnPath('/workshop/pick-list?q=1', ORIGIN)).toBe('/workshop/pick-list?q=1')
    })
})
