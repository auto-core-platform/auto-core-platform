import type { DecisionChoiceInput, DecisionResult } from './decision.types.js';

/** `signal` lets the caller cancel an in-flight provider call (e.g. after its own deadline). */
export interface DecisionProviderOptions {
  signal?: AbortSignal;
}

export interface DecisionProvider {
  readonly providerId: string;
  decide(
    input: DecisionChoiceInput,
    options?: DecisionProviderOptions,
  ): Promise<DecisionResult | null>;
}
