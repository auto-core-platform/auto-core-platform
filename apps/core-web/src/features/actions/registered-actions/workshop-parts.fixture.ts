import { createToteSlipPrintAction } from '@/features/workshop/tote-slip'
import {
  createPartsShortageOrderAction,
  createPartsShortageReserveAction,
  createPartsShortageTransferAction,
} from '../parts-shortage-actions'
import { createToteSlipOpenAction } from '../tote-slip-open-action'
import {
  createWorkshopPartLineIssueAction,
  createWorkshopPartLineNotFoundAction,
  createWorkshopPartLineReplaceSuccessorAction,
  createWorkshopPartLineReturnStagedAction,
  createWorkshopPartLineTakeFromStockAction,
  createWorkshopPartLineUndoIssueAction,
  createWorkshopPartRequestAssignAction,
  createWorkshopPartRequestCancelAction,
  createWorkshopPartRequestExcludeAction,
} from '../workshop-part-request-actions'
import { createWorkshopPickBoxReturnedAction } from '../workshop-pick-box-actions'

export const registeredWorkshopPartsActions = () => [
  createPartsShortageOrderAction({ label: 'Order', entries: [] }),
  createPartsShortageReserveAction({ label: 'Reserve', entries: [] }),
  createPartsShortageTransferAction({ label: 'Transfer', entries: [] }),
  createToteSlipPrintAction('Print'),
  createToteSlipOpenAction('Print', '/'),
  createWorkshopPartLineIssueAction({ label: 'Issue', entries: [] }),
  createWorkshopPartLineNotFoundAction({ label: 'Not found', entries: [] }),
  createWorkshopPartLineReplaceSuccessorAction({ label: 'Replace with successor', entries: [] }),
  createWorkshopPartLineReturnStagedAction({ label: 'Return to stock', entries: [] }),
  createWorkshopPartLineTakeFromStockAction({ label: 'Take from stock', entries: [] }),
  createWorkshopPartLineUndoIssueAction({ label: 'Undo issue', entries: [] }),
  createWorkshopPartRequestAssignAction({ label: 'Assign', entries: [] }),
  createWorkshopPartRequestCancelAction({ label: 'Cancel', entries: [] }),
  createWorkshopPartRequestExcludeAction({ label: 'Exclude', entries: [] }),
  createWorkshopPickBoxReturnedAction({ label: 'Put back', entries: [] }),
]
