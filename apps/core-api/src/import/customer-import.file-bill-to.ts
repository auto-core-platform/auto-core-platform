import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';

export type FileBillToIds = {
  ids: Set<string>;
  payersWithEarlierDependents: Set<string>;
  billToById: Map<string, string>;
};

/** The row's external id and its bill-to, both trimmed; empty when absent. */
function fileIdPair(
  headers: string[],
  row: string[],
  mapping: Record<string, string>,
): { id: string; billTo: string } {
  const record = rowToRecord(headers, row);
  return {
    id: record[mapping.external_id ?? '']?.trim() ?? '',
    billTo: record[mapping.bill_to_external_id ?? '']?.trim() ?? '',
  };
}

/** Collects the file's ids from consecutive slices of it, in file order. */
function createFileBillToCollector(mapping: Record<string, string>) {
  const ids = new Set<string>();
  const billToById = new Map<string, string>();
  const namedBeforeDefined = new Set<string>();
  /** Every payer any row names; `billToById` only holds the last one of a repeated id. */
  const namedPayers = new Set<string>();
  return {
    namedPayers,
    add(slice: ParsedCsv): void {
      for (const row of slice.rows) {
        const { id, billTo } = fileIdPair(slice.headers, row, mapping);
        if (billTo) {
          namedPayers.add(billTo);
          if (!ids.has(billTo)) namedBeforeDefined.add(billTo);
        }
        if (id) {
          ids.add(id);
          if (billTo) billToById.set(id, billTo);
        }
      }
    },
    result(): FileBillToIds {
      return {
        ids,
        billToById,
        payersWithEarlierDependents: new Set(
          [...namedBeforeDefined].filter((id) => ids.has(id)),
        ),
      };
    },
  };
}

/** The file's external ids, each row's bill-to, and the payers that a row earlier in the file names. */
export function collectFileBillToIds(
  parsed: ParsedCsv,
  mapping: Record<string, string>,
): FileBillToIds {
  const collector = createFileBillToCollector(mapping);
  collector.add(parsed);
  return collector.result();
}

/** Keeps only what is asked about a named payer, so a cached file stays small. */
function onlyNamedPayers(
  all: FileBillToIds,
  named: ReadonlySet<string>,
): FileBillToIds {
  return {
    ids: new Set([...named].filter((id) => all.ids.has(id))),
    billToById: new Map([...all.billToById].filter(([id]) => named.has(id))),
    payersWithEarlierDependents: all.payersWithEarlierDependents,
  };
}

async function readWholeFile(
  slices: AsyncIterable<ParsedCsv>,
  mapping: Record<string, string>,
): Promise<FileBillToIds> {
  const collector = createFileBillToCollector(mapping);
  for await (const slice of slices) {
    collector.add(slice);
  }
  return onlyNamedPayers(collector.result(), collector.namedPayers);
}

const CACHED_FILES = 4;

/**
 * The bill-to ids of the whole upload. A background dry run plans one batch (or one reconcile
 * unit) at a time, so it reads the file through `input.fileSlices` and remembers the result per
 * file content and mapped columns.
 */
export class FileBillToIndex {
  private readonly cache = new Map<string, Promise<FileBillToIds>>();

  load(input: ImportDryRunInput, parsed: ParsedCsv): Promise<FileBillToIds> {
    const { mapping, fileSlices } = input;
    if (!fileSlices || !mapping.bill_to_external_id) {
      return Promise.resolve(collectFileBillToIds(parsed, mapping));
    }
    const key = JSON.stringify([
      parsed.sha256,
      mapping.external_id,
      mapping.bill_to_external_id,
    ]);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const loading = readWholeFile(fileSlices(), mapping);
    this.cache.set(key, loading);
    loading.catch(() => this.cache.delete(key));
    if (this.cache.size > CACHED_FILES) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    return loading;
  }
}
