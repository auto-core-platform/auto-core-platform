import { BadRequestException } from '@nestjs/common';
import { IMPORT_ERROR_CODES } from './import.constants.js';

/**
 * An unclosed quote makes a reader take the rest of the file as one cell. Fed with the raw text
 * (any line ends, any chunking), this names the line on which that quote was opened.
 */
export function createCsvQuoteGuard(): {
  feed: (text: string) => void;
  assertClosed: () => void;
} {
  let inQuotes = false;
  let line = 1;
  let openedOn = 1;
  let previous = '';
  return {
    feed(text) {
      for (const char of text) {
        if (char === '"') {
          // A quote right after a closing one is an escaped quote, not a new opening.
          if (!inQuotes && previous !== '"') openedOn = line;
          inQuotes = !inQuotes;
        } else if (char === '\r' || (char === '\n' && previous !== '\r')) {
          line += 1;
        }
        previous = char;
      }
    },
    assertClosed() {
      if (!inQuotes) return;
      throw new BadRequestException({
        code: IMPORT_ERROR_CODES.UNCLOSED_QUOTE,
        message: `Quote opened in line ${openedOn} is not closed`,
        line: openedOn,
      });
    },
  };
}

export function assertCsvQuotesClosed(text: string): void {
  const guard = createCsvQuoteGuard();
  guard.feed(text);
  guard.assertClosed();
}
