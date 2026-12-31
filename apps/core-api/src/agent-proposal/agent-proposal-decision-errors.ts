import {
  BadRequestException,
  ConflictException,
  HttpException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AgentProposal } from '@prisma/client';

/** Stable wire codes of refused proposal decisions (AUT-2798). */
export const AGENT_PROPOSAL_EXPIRED = 'AGENT_PROPOSAL_EXPIRED';
export const AGENT_PROPOSAL_ALREADY_DECIDED = 'AGENT_PROPOSAL_ALREADY_DECIDED';
export const AGENT_PROPOSAL_MANUAL_ONLY = 'AGENT_PROPOSAL_MANUAL_ONLY';
export const AGENT_PROPOSAL_NOT_EXECUTABLE = 'AGENT_PROPOSAL_NOT_EXECUTABLE';
export const AGENT_FINDING_TASK_NOT_CREATED = 'AGENT_FINDING_TASK_NOT_CREATED';

export function readHttpErrorCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  return typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    typeof body.code === 'string'
    ? body.code
    : undefined;
}

/** AUT-4825: the task of a text-only finding failed, so the finding stays open. */
export function findingTaskNotCreated(cause: unknown): ConflictException {
  return new ConflictException(
    {
      code: AGENT_FINDING_TASK_NOT_CREATED,
      message: 'The task was not created. The finding is still open.',
    },
    { cause },
  );
}

export function proposalExpired(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: AGENT_PROPOSAL_EXPIRED,
    message: 'Proposal has expired',
  });
}

export function proposalAlreadyDecided(message: string): ConflictException {
  return new ConflictException({
    code: AGENT_PROPOSAL_ALREADY_DECIDED,
    message,
  });
}

export function proposalManualOnly(
  message: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: AGENT_PROPOSAL_MANUAL_ONLY,
    message,
  });
}

/** Gives the registry's "unsupported action" refusal its own code; other failures pass through. */
export function asNotExecutable(error: unknown): unknown {
  return error instanceof BadRequestException
    ? new BadRequestException({
        code: AGENT_PROPOSAL_NOT_EXECUTABLE,
        message: error.message,
      })
    : error;
}

/**
 * Repeating one's own decision (double click, retry) stays idempotent. Anyone
 * else must learn that theirs was not taken (AUT-2798).
 */
export function assertOwnDecision(
  proposal: AgentProposal,
  deciderId: string,
): void {
  if (proposal.decided_by !== deciderId) {
    throw proposalAlreadyDecided(
      `Proposal is already ${proposal.status.toLowerCase()} by another user`,
    );
  }
}
