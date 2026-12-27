export type SettlementMutationErrorKey =
  | 'settlement.errors.recordFailed'
  | 'settlement.errors.reconcileFailed'
  | 'settlement.errors.cancellationFailed'
  | 'settlement.errors.missingIdempotencyKey'
  | 'settlement.errors.notBooked'
  | 'settlement.errors.stateUnknown'

export class SettlementMutationError extends Error {
  readonly i18nKey: SettlementMutationErrorKey

  constructor(i18nKey: SettlementMutationErrorKey) {
    super(i18nKey)
    this.name = 'SettlementMutationError'
    this.i18nKey = i18nKey
  }
}
