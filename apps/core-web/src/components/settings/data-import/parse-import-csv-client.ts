import { IMPORT_UPLOAD_MAX_BYTES } from './import-upload-limit'

export type ParsedImportCsvPreview = {
  headers: string[]
  rows: string[][]
  delimiter: ';' | ','
  /** True when the file was not valid UTF-8 and was read as Windows-1252. */
  convertedFromWindows1252: boolean
}

export const IMPORT_PREVIEW_MAX_BYTES = 1024 * 1024

function firstCsvRecord(text: string): string {
  let inQuotes = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"') inQuotes = !inQuotes
    else if (!inQuotes && (char === '\r' || char === '\n'))
      return text.slice(0, index)
  }
  return text
}

function restoreReportSourceHeaders(headers: string[]): string[] {
  const diagnosticStart = headers.length - (headers.at(-1) === 'note' ? 4 : 3)
  if (
    headers[0] !== 'row_no' ||
    headers.slice(diagnosticStart, diagnosticStart + 3).join(';') !==
      'error_field;error_message;error_code'
  )
    return headers
  return headers.map((header, index) =>
    index > 0 && index < diagnosticStart
      ? header.replace(/^'(?=['=+\-@\t\r])/, '')
      : header,
  )
}

function detectDelimiter(headerLine: string): ';' | ',' {
  const semicolonColumns = parseCsvRecords(headerLine, ';')[0]?.length ?? 0
  const commaColumns = parseCsvRecords(headerLine, ',')[0]?.length ?? 0
  return semicolonColumns >= commaColumns ? ';' : ','
}

function parseCsvRecords(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let currentRow: string[] = []
  let currentCell = ''
  let inQuotes = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          currentCell += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        currentCell += char
      }
      continue
    }

    if (char === '"') {
      inQuotes = true
      continue
    }

    if (char === delimiter) {
      currentRow.push(currentCell)
      currentCell = ''
      continue
    }

    if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') {
        index += 1
      }
      currentRow.push(currentCell)
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow)
      }
      currentRow = []
      currentCell = ''
      continue
    }

    currentCell += char
  }

  currentRow.push(currentCell)
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow)
  }

  return rows
}

/** The line on which a quote was opened that the file never closes, or null. */
function unclosedQuoteLine(text: string): number | null {
  const quotes = Array.from(text.matchAll(/"/g), (match) => match.index)
  if (quotes.length % 2 === 0) return null
  let opening = quotes.length - 1
  // Directly after a closing quote it is an escaped quote of the same cell, not a new opening.
  while (opening > 0 && quotes[opening] === quotes[opening - 1] + 1) opening -= 2
  return text.slice(0, quotes[opening]).split(/\r\n|\r|\n/).length
}

/** Refuses a file whose last cell would swallow every line after an unclosed quote. */
function assertQuotesClosed(text: string): void {
  const line = unclosedQuoteLine(text)
  if (line === null) return
  throw Object.assign(new Error('Unclosed quote in CSV file'), {
    data: { code: 'IMPORT_CSV_UNCLOSED_QUOTE', line },
  })
}

/** Decodes as UTF-8; falls back to Windows-1252 (Excel "CSV" in DE/AT) when the bytes are not valid UTF-8. */
function decodeImportCsvBuffer(
  buffer: ArrayBuffer,
  partial: boolean,
): { text: string; convertedFromWindows1252: boolean } {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer, { stream: partial })
    return { text, convertedFromWindows1252: false }
  } catch {
    return {
      text: new TextDecoder('windows-1252').decode(buffer),
      convertedFromWindows1252: true,
    }
  }
}

/** Re-encodes a Windows-1252 CSV file as UTF-8 so the backend accepts it. */
export async function convertImportCsvFileToUtf8(file: File): Promise<File> {
  const text = new TextDecoder('windows-1252').decode(await file.arrayBuffer())
  return new File([text], file.name, { type: file.type || 'text/csv' })
}

export async function parseImportCsvFile(
  file: File,
): Promise<ParsedImportCsvPreview> {
  const truncated = file.size > IMPORT_UPLOAD_MAX_BYTES
  const buffer = truncated
    ? await file.slice(0, IMPORT_PREVIEW_MAX_BYTES).arrayBuffer()
    : await file.arrayBuffer()
  const decoded = decodeImportCsvBuffer(buffer, truncated)
  const text = decoded.text.replace(/^\uFEFF/, '')
  // A truncated preview may end inside a quoted cell; the server reads the whole file.
  if (!truncated) assertQuotesClosed(text)
  const delimiter = detectDelimiter(firstCsvRecord(text))
  const records = parseCsvRecords(text, delimiter)
  const headers = restoreReportSourceHeaders(
    records[0]?.map((cell) => cell.trim()) ?? [],
  )
  const rows = records.slice(1)
  if (truncated && rows.length > 0) {
    rows.pop()
  }
  return { headers, rows, delimiter, convertedFromWindows1252: decoded.convertedFromWindows1252 }
}

export async function sha256HexFromFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}
