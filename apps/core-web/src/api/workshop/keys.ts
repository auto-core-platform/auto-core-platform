import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

export const workshopKeys = {
  all: ['workshop'] as const,
  orders: () => [...workshopKeys.all, 'orders'] as const,
  intakeUndo: (orderId: string) => [...workshopKeys.all, 'intake-undo', orderId] as const,
  orderVatRates: (orderId: string | undefined) => [...workshopKeys.all, 'vat-rates', orderId] as const,
  ordersPage: (queryParams?: DataTableQueryParams) => [...workshopKeys.orders(), queryParams] as const,
  /** ADR-0035 infinite order list; its own family so an offset refresh never restarts the cursor chain. */
  orderCursorLists: () => [...workshopKeys.all, 'orders-cursor'] as const,
  orderCursorList: (params: Record<string, string | undefined>) =>
    [...workshopKeys.orderCursorLists(), params] as const,
  orderCappedCounts: () => [...workshopKeys.all, 'orders-capped-count'] as const,
  /** AUT-4021, AUT-4033: count of one view tab; under the capped counts, so a create resets it with them (AUT-2497). */
  orderViewCount: (search: string, digest: string | undefined) =>
    [...workshopKeys.orderCappedCounts(), 'view', search, digest] as const,
  orderCappedCount: (filters: Record<string, string | undefined>) =>
    [...workshopKeys.orderCappedCounts(), filters] as const,
  /** AUT-4132: the mail text of a visit, by what it is built from. */
  appointmentMailPreview: (request: object) => [...workshopKeys.all, 'appointment-mail-preview', request] as const,
  /** AUT-4147: what "Kunde informieren" shows before a choice; null while the dialog is closed. */
  rescheduleNoticeStatus: (orderId: string | null) => [...workshopKeys.all, 'reschedule-notice-status', orderId] as const,
  pickList: () => [...workshopKeys.all, 'pick-list'] as const,
  /** Under `pickList()`: a pick refreshes the staged boxes too (AUT-4092). */
  stagedBoxes: () => [...workshopKeys.pickList(), 'staged'] as const,
  partRequests: () => [...workshopKeys.all, 'part-requests'] as const,
  pickListPage: (queryParams?: DataTableQueryParams, when?: PickListWhen) =>
    [...workshopKeys.pickList(), queryParams, when] as const,
  /** Every order detail; an issue or cancel of a part line refreshes them all. */
  details: () => [...workshopKeys.all, 'order'] as const,
  detail: (id: string) => [...workshopKeys.details(), id] as const,
  /** Under `pickList()`: every pick, conflict and part-request assignment that invalidates the queue refreshes the Fehlmenge badges too. */
  pickShortages: (orderIds: string[]) => [...workshopKeys.pickList(), 'shortages', ...orderIds] as const,
  pickAvailability: (id: string) => [...workshopKeys.all, 'pick-availability', id] as const,
  taskChecklist: (orderId: string, taskId: string) =>
    [...workshopKeys.all, 'taskChecklist', orderId, taskId] as const,
  order: (id: string) => workshopKeys.detail(id),
  /** AUT-4587: the prefix of `invoiceKeys.orderCostBearers`; importing `../sales` would pull it into the startup bundle. */
  orderCostBearers: (orderId: string) => ['invoices', 'order-cost-bearers', orderId] as const,
  /** AUT-4587: under the detail, so whatever changes the order's lines reloads who pays them. */
  payerOptions: (id: string) => [...workshopKeys.detail(id), 'payer-options'] as const,
  cancelPreview: (id: string) => [...workshopKeys.order(id), 'cancel-preview'] as const,
  billingPreview: (id: string, signature: string) =>
    [...workshopKeys.detail(id), 'billing-preview', signature] as const,
  /** AUT-4682: fee lines of a preparation order that still need a cost. */
  feeCosts: (id: string) => [...workshopKeys.order(id), 'fee-costs'] as const,
  intakeChanges: (id: string) => [...workshopKeys.order(id), 'intake-changes'] as const,
  /** `version` is the order's `updatedAt`, so a change of the order reads the history again. */
  history: (id: string, version: string) => [...workshopKeys.order(id), 'history', version] as const,
  partyChange: (id: string) => [...workshopKeys.order(id), 'party-change'] as const,
  extraWorkIssued: (id: string) => [...workshopKeys.order(id), 'extra-work-issued'] as const,
  taskLaborEntries: (orderId: string, taskId: string) =>
    [...workshopKeys.all, 'taskLaborEntries', orderId, taskId] as const,
  taskLineItemsSave: () => [...workshopKeys.all, 'task-line-items'] as const,
  /** AUT-3911 */
  payerAvailability: (bearer: string | null, vehicleId: string | undefined) =>
    [...workshopKeys.all, 'payer-availability', bearer, vehicleId ?? null] as const,
  payerProposal: (vehicleId: string, customerId: string) =>
    [...workshopKeys.all, 'payer-proposal', vehicleId, customerId] as const,
  search: (query: string) => [...workshopKeys.all, 'search', query] as const,
  planner: (from?: string, to?: string, bayId?: string, allDatedUnassigned?: boolean, serviceAdvisor?: string) =>
    from && to
      ? ([
          ...workshopKeys.all,
          'planner',
          from,
          to,
          bayId ?? 'all',
          ...(allDatedUnassigned ? ['all-dated-unassigned'] : []),
          ...(serviceAdvisor ? [`advisor:${serviceAdvisor}`] : []),
        ] as const)
      : ([...workshopKeys.all, 'planner'] as const),
  /** AUT-4142: under the planner key, so moved appointments are searched again. */
  plannerSearch: (query: string, from: string, to: string) => [...workshopKeys.all, 'planner', 'search', query, from, to] as const,
  /** AUT-3923: under the planner key, so whatever refreshes the planner refreshes it. */
  intakeDay: (from: string, to: string) => [...workshopKeys.all, 'planner', 'intake-day', from, to] as const,
  /** Every week and site of the capacity grid, to refresh them all. */
  capacityAll: () => [...workshopKeys.all, 'capacity'] as const,
  capacity: (weekStart?: string, siteId?: string) =>
    [...workshopKeys.all, 'capacity', weekStart ?? 'current', siteId ?? 'active'] as const,
  freeSlots: (search: unknown) => [...workshopKeys.all, 'free-slots', search] as const,
  freeSlotPages: (search: unknown) => [...workshopKeys.freeSlots(search), 'pages'] as const,
  settings: () => [...workshopKeys.all, 'settings'] as const,
  deductionAccounts: () => [...workshopKeys.all, 'deduction-accounts'] as const,
  holidays: (from?: string, to?: string) =>
    [...workshopKeys.all, 'holidays', from ?? 'year', to ?? 'year'] as const,
  /** HR leave data re-charged by holiday changes (hrKeys.all lives in hr.ts, which imports this file). */
  hrLeaveAll: () => ['hr'] as const,
  holidaysAll: () => [...workshopKeys.all, 'holidays'] as const,
  boardResources: () => [...workshopKeys.all, 'board', 'resources'] as const,
  boardActive: () => [...workshopKeys.all, 'board', 'active'] as const,
  lastOdometer: (vehicleId: string) => [...workshopKeys.all, 'last-odometer', vehicleId] as const,
  vehicleOpenOrders: (vehicleId: string) => [...workshopKeys.all, 'vehicle-open-orders', vehicleId] as const,
}

/** AUT-4079 day filter of the pick queue; `tomorrow` is the next working day. */
export type PickListWhen = 'today' | 'tomorrow' | 'all'
