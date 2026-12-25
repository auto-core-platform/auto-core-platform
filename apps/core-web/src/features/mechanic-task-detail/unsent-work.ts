/** AUT-4463: photos and notes of a task that no finding carries yet. */
export type UnsentWork = {
  notes: string
  /** Text of the latest finding the advisor got. */
  sentText: string | null
  fileCount: number
  uploading: boolean
}

export function summarizeUnsentWork({ notes, sentText, fileCount, uploading }: UnsentWork) {
  const text = notes.trim()
  const note = text !== '' && text !== sentText
  return {
    note,
    any: note || fileCount > 0 || uploading,
    // The server needs new text with every finding: a file alone, or one added after sending, needs a line.
    needsText: fileCount > 0 && !note,
  }
}

export function textToSend(notes: string, addedText: string): string {
  return [notes.trim(), addedText.trim()].filter(Boolean).join('\n')
}
