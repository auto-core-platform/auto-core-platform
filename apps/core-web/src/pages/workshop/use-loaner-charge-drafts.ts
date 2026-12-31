import { useRef, useState } from 'react'
import type { LoanerChargeKind } from '@/api/loaner-charges'
import {
  loanerChargeProblem,
  toLoanerChargeInputs,
  type LoanerChargeDraft,
} from './loaner-charges'

/** Kinds that cannot be saved yet: not taxable, but no account is set for them. */
export function blockedLoanerKinds(
  preview: { nonTaxableAccountSet: boolean; nonTaxableKinds: readonly string[] } | undefined,
): readonly string[] {
  return preview && !preview.nonTaxableAccountSet ? preview.nonTaxableKinds : []
}

/** The added cost rows of one return or follow-up; problems show after the first save attempt. */
export function useLoanerChargeDrafts(blockedKinds: readonly string[]) {
  const [drafts, setDrafts] = useState<LoanerChargeDraft[]>([])
  const [flagged, setFlagged] = useState(false)
  const [skipFuel, setSkipFuel] = useState(false)
  const nextKey = useRef(0)

  return {
    drafts,
    flagged,
    blockedKinds,
    skipFuel,
    setSkipFuel,
    dirty: drafts.length > 0 || skipFuel,
    add(kind: LoanerChargeKind) {
      nextKey.current += 1
      const key = nextKey.current
      setDrafts((current) => [...current, { key, kind, amount: '' }])
    },
    update(key: number, change: Partial<LoanerChargeDraft>) {
      setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...change } : draft)))
    },
    remove(key: number) {
      setDrafts((current) => current.filter((draft) => draft.key !== key))
    },
    /** False shows what is missing at the rows. */
    validate() {
      const ok = drafts.every((draft) => loanerChargeProblem(draft, blockedKinds) === null)
      setFlagged(!ok)
      return ok
    },
    /** The added rows, plus the calculated fuel row when it is charged. */
    inputs(chargeFuel: boolean) {
      return [...(chargeFuel && !skipFuel ? [{ kind: 'FUEL' as const }] : []), ...toLoanerChargeInputs(drafts)]
    },
  }
}

export type LoanerChargeDrafts = ReturnType<typeof useLoanerChargeDrafts>
