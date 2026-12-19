import { describe, expect, it } from 'vitest'
import deCommon from '../../../../locales/de/common.json'
import deCustomers from '../../../../locales/de/customers.json'
import deVehicles from '../../../../locales/de/vehicles.json'
import deAgent from '../../../../locales/de/agent.json'
import deNav from '../../../../locales/de/nav.json'
import enNav from '../../../../locales/en/nav.json'
import deSales from '../../../../locales/de/sales.json'
import enSales from '../../../../locales/en/sales.json'

/** AUT-2457: one name per thing outside the admin area. */
describe('user-facing terms (AUT-2457)', () => {
  it('uses Änderungsverlauf, never Änderungsprotokoll or Audit-Logs, for the customer change log', () => {
    const text = JSON.stringify([deCustomers, deCommon])
    expect(text).not.toContain('Änderungsprotokoll')
    expect(text).not.toContain('Audit-Logs')
    expect(deCustomers.activity.types.audit).toBe(deCommon.actions.auditHistory)
  })

  it('names invoices Verkaufsrechnungen / Sales Invoices in navigation and page title', () => {
    expect(deNav.modules.salesInvoices).toBe(deSales.invoices.list.title)
    expect(deNav.modules.salesInvoices).toBe('Verkaufsrechnungen')
    expect(enNav.modules.salesInvoices).toBe(enSales.invoices.list.title)
  })

  it('has no Entscheidungs-Schatten tab and no Nachpflegen action', () => {
    expect(deAgent.tabs.decisionShadow).not.toContain('Schatten')
    expect(deVehicles.pickerlDue.unknownHintAction).toBe('Daten ergänzen')
  })
})
