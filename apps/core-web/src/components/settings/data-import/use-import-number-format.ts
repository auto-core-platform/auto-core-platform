import * as React from 'react'

import {
  readImportNumberQuestion,
  type ImportNumberQuestion,
  type ImportNumberReading,
} from './import-number-format-question'

type Asked = ImportNumberQuestion & {
  file: File
  mappingKey: string
  reading: ImportNumberReading | null
}

/** Keeps the open number-format question and its answer for exactly one file and mapping. */
export function useImportNumberFormat(file: File | null, mapping: Record<string, string>) {
  const [asked, setAsked] = React.useState<Asked | null>(null)
  const mappingKey = JSON.stringify(mapping)
  const current =
    asked && asked.file === file && asked.mappingKey === mappingKey ? asked : null

  return {
    question: current,
    isUnanswered: current !== null && current.reading === null,
    choose: (reading: ImportNumberReading) => setAsked((prev) => prev && { ...prev, reading }),
    /** Takes over the question from a failed dry run. False when the error is something else. */
    askFrom: (error: unknown) => {
      const question = readImportNumberQuestion(error)
      if (!question || !file) return false
      setAsked({ ...question, file, mappingKey, reading: null })
      return true
    },
  }
}
