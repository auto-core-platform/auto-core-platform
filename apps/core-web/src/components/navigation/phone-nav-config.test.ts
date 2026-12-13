import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { getPhoneNavDestinations, getPhoneNavVariant } from './phone-nav-config'

const ids = (role: Parameters<typeof accessForRole>[0]) =>
  getPhoneNavDestinations({ platformRole: null, access: accessForRole(role) }).map((item) => item.id)

describe('phone bottom navigation destinations per role', () => {
  it('service advisor: Orders, Appointments (planner)', () => {
    expect(getPhoneNavVariant(accessForRole('SALES'))).toBe('advisor')
    expect(ids('SALES')).toEqual(['workshop-orders', 'workshop-planner'])
  })

  it('other roles: Dashboard, Orders', () => {
    for (const role of ['OWNER', 'ADMIN', 'DEMO', null] as const) {
      expect(getPhoneNavVariant(accessForRole(role))).toBe('default')
    }
    expect(ids('OWNER')).toEqual(['dashboard', 'workshop-orders'])
    expect(ids('ADMIN')).toEqual(['dashboard', 'workshop-orders'])
  })

  it('keeps the advisor variant exactly for SALES among the legacy roles', () => {
    const advisorRoles = (['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO', 'ACCOUNTING'] as const).filter(
      (role) => getPhoneNavVariant(accessForRole(role)) === 'advisor',
    )
    expect(advisorRoles).toEqual(['SALES'])
  })

  it('takes links and active rules from the sidebar config and short labels for the bar', () => {
    const [orders, planner] = getPhoneNavDestinations({ platformRole: null, access: accessForRole('SALES') })
    expect(orders.to).toBe('/workshop/orders')
    expect(orders.isActive('/workshop/intake', '')).toBe(false)
    expect(planner.to).toBe('/workshop/planner')
    expect([orders.phoneLabelKey, planner.phoneLabelKey]).toEqual(['phoneNav.orders', 'phoneNav.appointments'])
  })
})
