import { useRef, useState } from 'react'

/**
 * AUT-4463: the finish dialog's sends. Busy from the tap until the notes are saved, the finding is sent and,
 * for "send and finish", the task is finished, so nothing in between can be cancelled or tapped twice.
 */
export function useFindingSendSequence(
  reportText: (text: string) => Promise<boolean>,
  finishTask: () => Promise<void>,
) {
  const [busy, setBusy] = useState(false)
  const runningRef = useRef(false)

  const run = async (text: string, finish: boolean) => {
    if (runningRef.current) return
    runningRef.current = true
    setBusy(true)
    try {
      if ((await reportText(text)) && finish) await finishTask()
    } finally {
      runningRef.current = false
      setBusy(false)
    }
  }

  return {
    busy,
    report: (text: string) => void run(text, false),
    sendAndFinish: (text: string) => void run(text, true),
  }
}
