import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeSetupChecklist } from './EmployeeSetupChecklist'

registerGermanUiForTests()
afterEach(cleanup)

describe('EmployeeSetupChecklist', () => {
  it.each([
    [true, [deHr.employees.detailSheet.setup.schedule, deHr.employees.detailSheet.setup.site, deHr.employees.detailSheet.setup.account]],
    [false, [deHr.employees.detailSheet.setup.schedule, deHr.employees.detailSheet.setup.site]],
  ])('AUT-1408: canLinkAccount=%s lists the matching steps', (canLinkAccount, steps) => {
    render(<EmployeeSetupChecklist canLinkAccount={canLinkAccount} />)
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(steps)
  })
})
