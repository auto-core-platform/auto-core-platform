import { describe, expect, it } from 'vitest'
import { NO_ACCESS, toAccess } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import type { AuthSession } from '@/api/auth-session'
import { resolveFinanceCard } from './finance-cards'
import type { DashboardWidget } from './types'

const widget = (name: string): DashboardWidget => ({
  id: name,
  name,
  sourceKey: 'x',
  sourceLabel: 'x',
  href: '/x',
  displayType: 'metric',
  createdAt: '2026-10-01T00:00:00.000Z',
})

const MODULES_ON = { bankReconciliationEnabled: true, dunningEnabled: true } as AuthSession
const MODULES_OFF = { bankReconciliationEnabled: false, dunningEnabled: false } as AuthSession
const TEMPLATES = ['invoicesOverdue', 'invoicesOpen', 'purchaseBillsDue', 'bankOpenLines', 'dunningDue']
const cards = (access: Parameters<typeof resolveFinanceCard>[1], session: AuthSession = MODULES_ON) =>
  TEMPLATES.map((name) => resolveFinanceCard(widget(name), access, session))

describe('resolveFinanceCard', () => {
  it('WHEN ACCOUNTING has both modules on THEN every card links to its filtered list', () => {
    expect(cards(accessForRole('ACCOUNTING'))).toEqual([
      { kind: 'overdueInvoices', href: '/finance/receivables?overdueOnly=true' },
      { kind: 'openInvoices', href: '/finance/receivables' },
      { kind: 'billsDue', href: '/finance/payables?filter_due=pay_week' },
      { kind: 'bankLines', href: '/finance/bank-reconciliation' },
      { kind: 'dunningDue', href: '/finance/receivables?overdueOnly=true' },
    ])
  })

  it('WHEN the bank and dunning modules are off THEN those cards are hidden', () => {
    const [, , , bank, dunning] = cards(accessForRole('ACCOUNTING'), MODULES_OFF)
    expect([bank, dunning]).toEqual(['hidden', 'hidden'])
  })

  it('WHEN a member only reads invoices and bills THEN invoices stay plain widgets and bank and dunning are hidden (role matrix)', () => {
    const access = toAccess({ permissions: ['invoice.read', 'purchase.invoice.read'], uiProfile: 'STANDARD', permissionsVersion: 'v1' })
    expect(cards(access)).toEqual([null, null, { kind: 'billsDue', href: '/finance/payables?filter_due=pay_week' }, 'hidden', 'hidden'])
  })

  it('WHEN TECH opens a stored finance widget THEN no card that needs a finance right is shown (role matrix)', () => {
    expect(cards(accessForRole('TECH'))).toEqual([null, null, 'hidden', 'hidden', 'hidden'])
  })

  it('WHEN the permissions are not loaded yet THEN nothing is requested', () => {
    expect(cards(NO_ACCESS)).toEqual(['hidden', 'hidden', 'hidden', 'hidden', 'hidden'])
  })

  it('WHEN the widget is not a finance template THEN it stays a plain widget', () => {
    expect(resolveFinanceCard(widget('workshopToday'), accessForRole('ADMIN'), MODULES_ON)).toBeNull()
    expect(resolveFinanceCard(widget('Meine Kennzahl'), accessForRole('ADMIN'), MODULES_ON)).toBeNull()
  })
})
