import type { TFunction } from 'i18next'

import {
  createAgentProposalBatchActions,
  createAgentProposalSwitchSiteAction,
} from '../agent-proposal-actions'
import { createTriageSeenAction } from '../agent-supervision-actions'
import { createAgentProposalDecisionActions } from '../page-control-actions'

const t = ((key: string) => key) as TFunction<'agent'>

export const registeredAgentActions = () => [
  ...createAgentProposalBatchActions(t),
  ...Object.values(createAgentProposalDecisionActions(t)),
  createAgentProposalSwitchSiteAction(t, null),
  createTriageSeenAction(t),
]
