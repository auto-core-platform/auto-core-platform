import { createElement, Fragment } from 'react'
import type { WorkshopOrder } from '@/api/types'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { SafetyAnswerDialog } from './SafetyAnswerDialog'
import type { SafetyDefectAnswer } from './safety-answer'

function showInShell(element: ReturnType<typeof createElement>): void {
  requestEntityActionConfirm({ title: '', description: '', onConfirm: () => undefined, element })
}

/** Asks "Kunde informiert?" in the app shell; null when cancelled. */
export function askSafetyAnswer(order: WorkshopOrder): Promise<SafetyDefectAnswer | null> {
  return new Promise((resolve) => {
    let decided = false
    showInShell(
      createElement(SafetyAnswerDialog, {
        order,
        onDecision: (answer) => {
          // Radix closes the dialog after a button click as well, so only the first answer counts.
          if (decided) return
          decided = true
          showInShell(createElement(Fragment))
          resolve(answer)
        },
      }),
    )
  })
}
