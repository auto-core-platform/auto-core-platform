import { UnprocessableEntityException } from '@nestjs/common';
import { ZodError } from 'zod';

/** Stable codes for proposals that cannot be recorded or executed (AUT-2789). */
export const AGENT_PROPOSAL_SUBMIT_ERROR_CODES = {
  ACTION_TYPE_UNKNOWN: 'AGENT_PROPOSAL_ACTION_TYPE_UNKNOWN',
  PAYLOAD_INVALID: 'AGENT_PROPOSAL_PAYLOAD_INVALID',
} as const;

export function unknownActionTypeException(
  actionType: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: AGENT_PROPOSAL_SUBMIT_ERROR_CODES.ACTION_TYPE_UNKNOWN,
    message: `Unknown agent action type: ${actionType}`,
  });
}

export function invalidPayloadException(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: AGENT_PROPOSAL_SUBMIT_ERROR_CODES.PAYLOAD_INVALID,
    message: 'The action payload is invalid',
  });
}

/** Replaces a raw validator failure with the payload-invalid exception; other errors pass through. */
export function sanitizeValidatorError(error: unknown): unknown {
  return error instanceof ZodError ? invalidPayloadException() : error;
}
