import deWorkshop from '../../../../locales/de/workshop.json' with { type: 'json' }

/** German workshop UI strings for Playwright (default locale `de`). */
export const DE_WORKSHOP = {
  board: {
    title: deWorkshop.board.title,
    viewMode: deWorkshop.board.viewMode,
    search: deWorkshop.board.search,
    day: deWorkshop.board.day,
    unassigned: deWorkshop.board.unassigned,
    reassign: deWorkshop.board.reassign,
    presence: deWorkshop.board.presence,
    emptyColumn: deWorkshop.board.emptyColumn,
    completed: deWorkshop.board.completed,
    emptyResources: deWorkshop.board.emptyResources,
    loadError: deWorkshop.board.loadError,
    assignError: deWorkshop.board.assignError,
    movedToast: /^WO-\S+ → /, // AUT-1875: board move toast reads "WO-… → <target>"
    a11y: deWorkshop.board.a11y,
    handover: deWorkshop.board.handover,
  },
  orderCard: deWorkshop.orderCard,
  mechanic: {
    queue: {
      title: deWorkshop.mechanic.queue.title,
      searchAria: deWorkshop.mechanic.queue.searchAria,
    },
    taskDetail: {
      diagnostics: deWorkshop.mechanic.taskDetail.diagnostics,
      saveState: deWorkshop.mechanic.taskDetail.saveState,
      voiceNote: deWorkshop.mechanic.taskDetail.voiceNote,
      voiceNoteNoMicrophone: deWorkshop.mechanic.taskDetail.voiceNote.noMicrophone,
    },
  },
  orderHeader: {
    mileage: deWorkshop.orderHeader.mileage,
    fuel: deWorkshop.orderHeader.fuel,
    loanerHandOver: deWorkshop.orderHeader.loanerHandOver,
    loanerExtend: deWorkshop.orderHeader.loanerExtend,
    loanerOpenTitle: deWorkshop.orderHeader.loanerOpenTitle,
    loanerOpenReturn: deWorkshop.orderHeader.loanerOpenReturn,
    loanerReservedTitle: deWorkshop.orderHeader.loanerReservedTitle,
    loanerOpenNoShow: deWorkshop.orderHeader.loanerOpenNoShow,
    loanerOpenCancel: deWorkshop.orderHeader.loanerOpenCancel,
  },
  orders: {
    list: {
      title: deWorkshop.orders.list.title,
      partsPickHint: deWorkshop.orders.list.partsPickHint,
      partsPickQueue: deWorkshop.orders.list.partsPickQueue,
      orderNo: deWorkshop.orders.list.columns.orderNo,
      rowAria: deWorkshop.orders.list.rowAria,
    },
  },
  taskLineEditor: {
    searchPlaceholder: deWorkshop.taskLineEditor.searchPlaceholder,
    suggestionsAria: deWorkshop.taskLineEditor.suggestionsAria,
    qtyPlaceholder: deWorkshop.taskLineEditor.qtyPlaceholder,
    add: deWorkshop.taskLineEditor.add,
    resolvedHint: deWorkshop.taskLineEditor.resolvedHint,
  },
  taskList: {
    fitmentSearch: deWorkshop.taskList.fitmentSearch,
    reportedIssue: deWorkshop.taskList.reportedIssue,
    priority: deWorkshop.taskList.priority,
  },
  orderPriorityBadge: deWorkshop.orderPriorityBadge,
  planner: {
    bayFit: deWorkshop.planner.bayFit,
    page: deWorkshop.planner.page,
    createSheet: deWorkshop.planner.createSheet,
    quickRegister: deWorkshop.planner.quickRegister,
    onlineRequest: deWorkshop.planner.onlineRequest,
    viewMode: deWorkshop.planner.viewMode,
    grid: deWorkshop.planner.grid,
    overlap: deWorkshop.planner.overlap,
    peek: deWorkshop.planner.peek,
    search: deWorkshop.planner.search,
  },
  capacity: {
    page: deWorkshop.capacity.page,
    cell: deWorkshop.capacity.cell,
    weekGrid: deWorkshop.capacity.weekGrid,
    conflicts: deWorkshop.capacity.conflicts,
    chip: deWorkshop.capacity.chip,
    move: deWorkshop.capacity.move,
    slots: deWorkshop.capacity.slots,
    switchAndPlan: deWorkshop.capacity.switchAndPlan,
  },
  orderIntake: {
    title: deWorkshop.orderIntake.title,
  },
  checkout: deWorkshop.checkout,
  toteSlip: deWorkshop.toteSlip,
  checkoutSummary: {
    title: deWorkshop.checkoutSummary.title,
  },
  pick: {
    queue: deWorkshop.pick.queue,
    drawer: deWorkshop.pick.drawer,
    notFound: deWorkshop.pick.notFound,
    staged: deWorkshop.pick.staged,
    requests: deWorkshop.pick.requests,
  },
  warranty: {
    editor: deWorkshop.warranty.editor,
    type: deWorkshop.warranty.type,
    brand: deWorkshop.warranty.brand,
    field: deWorkshop.warranty.field,
    list: deWorkshop.warranty.list,
    claimsPage: deWorkshop.warrantyClaimsPage,
    approval: deWorkshop.warranty.approval,
    askApproval: deWorkshop.registryActions.askWarrantyApproval,
  },
} as const

export function workshopEmptyMechanicsTitle(): string {
  return DE_WORKSHOP.board.emptyResources.title.replace(
    '{{resource}}',
    DE_WORKSHOP.board.emptyResources.mechanics,
  )
}

export function workshopOrderAssignAria(orderNumber: string): string {
  return DE_WORKSHOP.orderCard.assignAria.replace('{{orderNumber}}', orderNumber)
}

export function workshopOrderMoveAria(orderNumber: string): string {
  return DE_WORKSHOP.orderCard.move.replace('{{orderNumber}}', orderNumber)
}

function workshopMechanicColumnLabel(mechanicName: string): string {
  return DE_WORKSHOP.board.a11y.resourceColumn
    .replace('{{resource}}', DE_WORKSHOP.board.a11y.resourceNoun.mechanic)
    .replace('{{label}}', mechanicName)
}

export function workshopBoardA11yDroppedOn(orderNumber: string, mechanicName: string): string {
  return DE_WORKSHOP.board.a11y.droppedOn
    .replace('{{order}}', orderNumber)
    .replace('{{column}}', workshopMechanicColumnLabel(mechanicName))
}
