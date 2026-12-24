import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { resolveLocalesRoot } from '../common/i18n/locales-root.js';
import { csvCell } from '../finance/receivables/receivables-csv.js';
import type { LegacyOpenItemView } from './legacy-open-item.view.js';

const BOM = '﻿';
const SEPARATOR = ';';

type OpenItemsBundle = {
  columns: Record<
    | 'legalEntity'
    | 'customer'
    | 'docType'
    | 'docNo'
    | 'docDate'
    | 'dueDate'
    | 'original'
    | 'remaining',
    string
  >;
  docType: Record<string, string>;
  overdue: string;
  csv: {
    currency: string;
    daysOverdue: string;
    yes: string;
    no: string;
    nextDue: string;
    overdueInstalments: string;
    overdueAmount: string;
  };
};

export type LegacyOpenItemCsvLabels = OpenItemsBundle & {
  language: DisplayLanguage;
};

const bundles = new Map<DisplayLanguage, LegacyOpenItemCsvLabels>();

/** Column heads, document types and yes/no from the shared finance bundle, as the screen shows them. */
export function legacyOpenItemCsvLabels(
  language: DisplayLanguage,
): LegacyOpenItemCsvLabels {
  let labels = bundles.get(language);
  if (!labels) {
    const root = resolveLocalesRoot(
      resolve(dirname(fileURLToPath(import.meta.url)), '../common/i18n'),
    );
    const finance = JSON.parse(
      readFileSync(resolve(root, language, 'finance.json'), 'utf8'),
    ) as { legacyOpenItems: OpenItemsBundle };
    labels = { ...finance.legacyOpenItems, language };
    bundles.set(language, labels);
  }
  return labels;
}

/** German: `05.12.2026` and decimal comma (de-AT Excel reads both as values); English: ISO date and decimal point. */
function day(value: string | null, language: DisplayLanguage): string {
  if (!value) return '';
  if (language === 'en') return value;
  const [year, month, date] = value.split('-');
  return `${date}.${month}.${year}`;
}

function amount(value: string, language: DisplayLanguage): string {
  return language === 'de' ? value.replace('.', ',') : value;
}

function line(cells: readonly string[]): string {
  return cells.join(SEPARATOR) + '\r\n';
}

export function legacyOpenItemsCsvHeader(
  labels: LegacyOpenItemCsvLabels,
  withEntity = false,
): string {
  const { columns } = labels;
  return (
    BOM +
    line(
      [
        ...(withEntity ? [columns.legalEntity] : []),
        columns.customer,
        columns.docType,
        columns.docNo,
        columns.docDate,
        columns.dueDate,
        labels.csv.currency,
        columns.original,
        columns.remaining,
        labels.overdue,
        labels.csv.daysOverdue,
        labels.csv.nextDue,
        labels.csv.overdueInstalments,
        labels.csv.overdueAmount,
      ].map(csvCell),
    )
  );
}

/** Text cells are escaped against formula injection; amounts are numbers in the language's decimal format. */
export function legacyOpenItemCsvLine(
  item: LegacyOpenItemView,
  labels: LegacyOpenItemCsvLabels,
  withEntity = false,
): string {
  const { language } = labels;
  return line([
    ...(withEntity ? [csvCell(item.legal_entity_name)] : []),
    csvCell(item.customer_name),
    csvCell(labels.docType[item.doc_type] ?? item.doc_type),
    csvCell(item.doc_no),
    day(item.doc_date, language),
    day(item.due_date, language),
    csvCell(item.currency),
    amount(item.original_amount, language),
    amount(item.remaining_amount, language),
    item.overdue ? labels.csv.yes : labels.csv.no,
    String(item.days_overdue),
    day(item.next_due_date, language),
    String(item.overdue_instalment_count),
    amount(item.overdue_amount, language),
  ]);
}
