import { CashMovementState, type Prisma } from '@prisma/client';

/** Movements that still wait for the signature of their register. */
export const WAITING_MOVEMENT = {
  signing_state: {
    notIn: [
      CashMovementState.DRAFT,
      CashMovementState.SIGNED,
      CashMovementState.CANCELLED,
      CashMovementState.NOT_REQUIRED,
    ],
  },
} satisfies Prisma.CashMovementWhereInput;
