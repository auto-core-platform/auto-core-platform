import type { FixtureRole } from '@/access/role-permissions'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import type {
  WorkshopEstimate,
  WorkshopEstimateOverrunWarning,
  WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'
import { ENTITY_ACTION_IDS, filterEntityActions, findEntityActionById } from './entity-action'
import {
  createWorkOrderEstimateActions,
  type WorkOrderEstimateActionContext,
  type WorkOrderEstimateActionRecord,
} from './work-order-estimate-actions'

const t = ((key: string) => key) as TFunction<'workshop'>
const definitions = createWorkOrderEstimateActions(t)

function makeVersion(
  overrides: Partial<WorkshopEstimateVersionSummary> = {},
): WorkshopEstimateVersionSummary {
  return {
    id: 'v1',
    approval: null,
    revoked_approvals: [],
    version: 1,
    status: 'DRAFT',
    sent_at: null,
    sent_channel: null,
    valid_from: null,
    valid_until: null,
    total_net: null,
    total_tax: null,
    total_gross: null,
    snapshot_sha256: null,
    legal_text_version: null,
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
    customer_questions: [],
    ...overrides,
  }
}

function makeOverrun(
  overrides: Partial<WorkshopEstimateOverrunWarning> = {},
): WorkshopEstimateOverrunWarning {
  return {
    detected_at: '2026-10-12T08:00:00.000Z',
    notified_at: null,
    notified_channel: null,
    notified_amount_gross: null,
    customer_reaction: null,
    note: null,
    requires_customer_notice: true,
    total_over_threshold: true,
    new_work_lines: false,
    approved_total_gross: '200.00',
    current_total_gross: '260.00',
    threshold_pct: '15.00',
    new_line_count: 0,
    ...overrides,
  }
}

function makeEstimate(
  versions: WorkshopEstimateVersionSummary[],
  overrides: Partial<WorkshopEstimate> = {},
): WorkshopEstimate {
  return {
    id: 'est-1',
    workshop_order_id: 'order-1',
    estimate_number: 'KV-2026-0001',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions,
    overrun_warning: null,
    send_enabled: true,
    customer_send_blockers: [],
    live_total_gross: '216.00',
    current_total_gross: null,
    deviation_pct: null,
    deviates: false,
    intake_question_required: false,
    remote_link_blocked: false,
    remote_link_order_possible: false,
    overrun_threshold_pct: '15.00',
    ...overrides,
  }
}

function makeRecord(
  overrides: Partial<WorkOrderEstimateActionRecord> = {},
): WorkOrderEstimateActionRecord {
  return {
    orderId: 'order-1',
    orderStatus: 'IN_PROGRESS',
    isLocked: false,
    estimate: null,
    waitingCustomerTaskCount: 0,
    ...overrides,
  }
}

function visibleIds(role: FixtureRole | null, record: WorkOrderEstimateActionRecord) {
  return filterEntityActions(definitions, accessForRole(role), record).map((a) => a.id)
}

describe('work order estimate registry actions', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['TECH', false],
    ['ACCOUNTING', false],
    ['DEMO', false],
    [null, false],
  ] as const)('gates all estimate and resume-waiting-tasks actions for role %s', (role, allowed) => {
    const record = makeRecord({ waitingCustomerTaskCount: 1 })
    const ids = visibleIds(role, record)
    if (allowed) {
      expect(ids).toEqual([
        ENTITY_ACTION_IDS.workOrderResumeWaitingTasks,
        ENTITY_ACTION_IDS.workOrderCreateEstimate,
      ])
    } else {
      expect(ids).toEqual([])
    }
  })

  it('hides sendEstimate while the open draft has no lines (AUT-1932)', () => {
    const record = makeRecord({
      estimate: makeEstimate([makeVersion({ status: 'DRAFT' })]),
      draftHasNoLines: true,
    })
    expect(visibleIds('SALES', record)).not.toContain(ENTITY_ACTION_IDS.workOrderSendEstimate)
  })

  it('offers sendEstimate for an open draft when send is enabled, and downloadEstimatePdf for sent versions', () => {
    const draftRecord = makeRecord({
      estimate: makeEstimate([makeVersion({ status: 'DRAFT' })]),
    })
    expect(visibleIds('SALES', draftRecord)).toEqual([
      ENTITY_ACTION_IDS.workOrderSendEstimate,
      ENTITY_ACTION_IDS.workOrderPreviewEstimate,
    ])

    const sentRecord = makeRecord({
      estimate: makeEstimate([makeVersion({ status: 'SENT' })]),
    })
    expect(visibleIds('SALES', sentRecord)).toEqual([
      ENTITY_ACTION_IDS.workOrderReviseEstimate,
      ENTITY_ACTION_IDS.workOrderRecordEstimateDecision,
      ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf,
    ])
  })

  it.each([
    ['INTAKE', true],
    ['IN_PROGRESS', false],
  ] as const)('offers planAppointment on a %s order: %s', (orderStatus, offered) => {
    const record = makeRecord({
      orderStatus,
      vehicleId: 'veh-1',
      estimate: makeEstimate([makeVersion({ status: 'APPROVED' })]),
    })
    expect(visibleIds('SALES', record).includes(ENTITY_ACTION_IDS.workOrderPlanAppointment)).toBe(offered)
  })

  it('offers planAppointment for an approved estimate with a vehicle, to SALES and not to TECH', () => {
    const record = makeRecord({
      orderStatus: 'INTAKE',
      vehicleId: 'veh-1',
      estimate: makeEstimate([makeVersion({ status: 'APPROVED' })]),
    })
    expect(visibleIds('SALES', record)).toContain(ENTITY_ACTION_IDS.workOrderPlanAppointment)
    expect(visibleIds('TECH', record)).toEqual([])
    expect(visibleIds('SALES', { ...record, vehicleId: null })).not.toContain(ENTITY_ACTION_IDS.workOrderPlanAppointment)
    expect(visibleIds('SALES', { ...record, isLocked: true })).not.toContain(ENTITY_ACTION_IDS.workOrderPlanAppointment)
  })

  it('offers overrun actions when overrun warning is active and requires customer notice', () => {
    const overrunRecord = makeRecord({
      estimate: makeEstimate([makeVersion({ status: 'APPROVED' })], {
        overrun_warning: makeOverrun(),
      }),
    })
    expect(visibleIds('ADMIN', overrunRecord)).toEqual([
      ENTITY_ACTION_IDS.workOrderReviseEstimate,
      ENTITY_ACTION_IDS.workOrderNotifyEstimateOverrun,
      ENTITY_ACTION_IDS.workOrderReviseAndSendEstimate,
      ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf,
    ])
  })

  it('offers to change a recorded decision until the order is completed (AUT-3892)', () => {
    const approval = { id: 'ap-1' } as WorkshopEstimateVersionSummary['approval']
    const decided = makeRecord({ estimate: makeEstimate([makeVersion({ status: 'DECLINED', approval })]) })
    const id = ENTITY_ACTION_IDS.workOrderChangeEstimateDecision
    expect(visibleIds('SALES', decided)).toContain(id)
    expect(visibleIds('TECH', decided)).not.toContain(id)
    for (const orderStatus of ['COMPLETED', 'INVOICED', 'CANCELLED']) {
      expect(visibleIds('OWNER', { ...decided, orderStatus })).not.toContain(id)
    }
    expect(visibleIds('OWNER', { ...decided, isLocked: true })).not.toContain(id)
    const open = makeRecord({ estimate: makeEstimate([makeVersion({ status: 'SENT' })]) })
    expect(visibleIds('SALES', open)).not.toContain(id)

    const changeEstimateDecision = vi.fn()
    const context = { navigate: vi.fn(), page: { changeEstimateDecision } }
    findEntityActionById(definitions, id, decided, context)?.run(decided, context)
    expect(changeEstimateDecision).toHaveBeenCalledTimes(1)
  })

  it('offers previewEstimate only for a draft, never for a sent version', () => {
    const sentRecord = makeRecord({ estimate: makeEstimate([makeVersion({ status: 'SENT' })]) })
    expect(visibleIds('SALES', sentRecord)).not.toContain(ENTITY_ACTION_IDS.workOrderPreviewEstimate)
    expect(visibleIds('TECH', makeRecord({ estimate: makeEstimate([makeVersion({ status: 'DRAFT' })]) }))).toEqual([])
  })

  it('drops the revise-and-send and notice actions once a sent version covers the current total', () => {
    const coveredRecord = makeRecord({
      estimate: makeEstimate(
        [makeVersion({ status: 'APPROVED' }), makeVersion({ id: 'v2', version: 2, status: 'SENT', total_gross: '260.00' })],
        { overrun_warning: makeOverrun() },
      ),
    })
    const ids = visibleIds('ADMIN', coveredRecord)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderRecordEstimateDecision)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderReviseAndSendEstimate)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderNotifyEstimateOverrun)
  })

  it.each([
    ['SCHEDULED', true],
    ['COMPLETED', false],
  ])('offers estimate creation on a %s order: %s', (orderStatus, offered) => {
    const ids = visibleIds('OWNER', makeRecord({ orderStatus }))
    expect(ids.includes(ENTITY_ACTION_IDS.workOrderCreateEstimate)).toBe(offered)
  })

  it('keeps only PDF download on a locked or invoiced order', () => {
    const lockedRecord = makeRecord({
      orderStatus: 'INVOICED',
      isLocked: true,
      waitingCustomerTaskCount: 2,
      estimate: makeEstimate([makeVersion({ status: 'SENT' })], {
        overrun_warning: makeOverrun(),
      }),
    })
    expect(visibleIds('OWNER', lockedRecord)).toEqual([
      ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf,
    ])
  })

  it('runs the page handler on the page and navigates with ?action from Cmd+K', () => {
    const navigate = vi.fn()
    const handlers = {
      resumeWaitingTasks: vi.fn(),
      createEstimate: vi.fn(),
      reviseEstimate: vi.fn(),
      notifyEstimateOverrun: vi.fn(),
      reviseAndSendEstimate: vi.fn(),
      sendEstimate: vi.fn(),
      recordEstimateDecision: vi.fn(),
      previewEstimate: vi.fn(),
      downloadEstimatePdf: vi.fn(),
    }
    const record = makeRecord()
    const pageContext: WorkOrderEstimateActionContext = { navigate, page: handlers }
    const paletteContext: WorkOrderEstimateActionContext = { navigate }

    const pairs: Array<[string, () => void]> = [
      [ENTITY_ACTION_IDS.workOrderResumeWaitingTasks, handlers.resumeWaitingTasks],
      [ENTITY_ACTION_IDS.workOrderCreateEstimate, handlers.createEstimate],
      [ENTITY_ACTION_IDS.workOrderReviseEstimate, handlers.reviseEstimate],
      [ENTITY_ACTION_IDS.workOrderNotifyEstimateOverrun, handlers.notifyEstimateOverrun],
      [ENTITY_ACTION_IDS.workOrderReviseAndSendEstimate, handlers.reviseAndSendEstimate],
      [ENTITY_ACTION_IDS.workOrderSendEstimate, handlers.sendEstimate],
      [ENTITY_ACTION_IDS.workOrderRecordEstimateDecision, handlers.recordEstimateDecision],
      [ENTITY_ACTION_IDS.workOrderPreviewEstimate, handlers.previewEstimate],
      [ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf, handlers.downloadEstimatePdf],
    ]

    for (const [id, spy] of pairs) {
      findEntityActionById(definitions, id, record, pageContext)?.run(record, pageContext)
      expect(spy).toHaveBeenCalledTimes(1)
    }
    expect(navigate).not.toHaveBeenCalled()

    for (const [id] of pairs) {
      findEntityActionById(definitions, id, record, paletteContext)?.run(record, paletteContext)
      expect(navigate).toHaveBeenCalledWith(`/workshop/orders/order-1?action=${id}`)
    }
  })
})
