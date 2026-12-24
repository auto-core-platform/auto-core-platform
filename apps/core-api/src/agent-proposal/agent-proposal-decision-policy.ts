import { AgentPolicyTier, type AgentProposal } from '@prisma/client';
import type { PendingActionExecutor } from '../pending-action-executor/pending-action-executor.types.js';
import type { AgentProposalPolicyEvaluator } from './agent-proposal-policy-evaluator.service.js';
import { proposalManualOnly } from './agent-proposal-decision-errors.js';

export async function assertPolicyAllowsApproval(
  policyEvaluator: AgentProposalPolicyEvaluator,
  proposal: AgentProposal,
  executor: PendingActionExecutor,
): Promise<void> {
  const evaluation = await policyEvaluator.evaluate(
    proposal.action_type,
    proposal.payload_json,
    executor,
  );
  if (evaluation.tier === AgentPolicyTier.HUMAN_ONLY) {
    throw proposalManualOnly(
      'Action requires human execution or exceeds policy limits: ' +
        evaluation.reasons.join(', '),
    );
  }
}
