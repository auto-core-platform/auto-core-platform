import { UnprocessableEntityException } from '@nestjs/common';
import { CustomFieldType, Prisma } from '@prisma/client';
import { optionList } from './custom-field-options.js';
import { asPlainRecord } from './custom-fields.validation.js';
import {
  CUSTOM_FIELD_VALUE_INVALID_CODE,
  MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH,
} from './custom-fields.constants.js';

type OptionLists = {
  options: unknown;
  retired_options: unknown;
  option_labels_en?: unknown;
};

function invalid(): never {
  throw new UnprocessableEntityException({
    code: CUSTOM_FIELD_VALUE_INVALID_CODE,
    message: `English option labels must map an option to a text of at most ${MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH} characters.`,
  });
}

/** Trimmed labels per option; an empty text means no label. */
function readRequested(
  requested: Record<string, unknown>,
  knownOptions: ReadonlySet<string>,
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const [option, raw] of Object.entries(requested)) {
    if (typeof raw !== 'string' || !knownOptions.has(option)) invalid();
    const label = raw.trim();
    if (label.length > MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH) invalid();
    if (label) labels.set(option, label);
  }
  return labels;
}

/** One label per option the definition still has: the requested one where the request decides. */
function labelsOfKeptOptions(
  next: OptionLists,
  current: ReadonlySet<string>,
  wanted: ReadonlyMap<string, string> | undefined,
  previous: OptionLists,
): Prisma.InputJsonObject | typeof Prisma.DbNull {
  const stored = new Map(
    Object.entries(asPlainRecord(previous.option_labels_en)),
  );
  const labels = [
    ...optionList(next.options),
    ...optionList(next.retired_options),
  ].flatMap((option) => {
    const replaced =
      wanted !== undefined && (current.has(option) || wanted.has(option));
    const label = replaced ? wanted.get(option) : stored.get(option);
    return typeof label === 'string' ? [[option, label] as const] : [];
  });
  return labels.length > 0 ? Object.fromEntries(labels) : Prisma.DbNull;
}

/**
 * The English option labels to store, or `undefined` to leave them. `requested` replaces the
 * labels of the options the caller sent; `null` clears them. An option that only stays because
 * records still hold it (retired, or not yet converted) keeps its label unless named.
 */
export function optionLabelsEnData(args: {
  type: CustomFieldType;
  requested: Record<string, unknown> | null | undefined;
  /** The options of this request, if it changes them. */
  submitted: readonly string[] | undefined;
  /** Options this request converts; a repeated request may name one that is already gone. */
  converted?: readonly string[];
  previous: OptionLists;
  /** The definition's options and retired options after this change. */
  next: OptionLists;
}): Prisma.InputJsonObject | typeof Prisma.DbNull | undefined {
  const { type, requested, submitted, converted = [], previous, next } = args;
  if (type !== CustomFieldType.SELECT) {
    if (requested && Object.keys(requested).length > 0) invalid();
    return undefined;
  }
  if (requested === undefined && submitted === undefined) return undefined;

  const current = new Set(submitted ?? optionList(previous.options));
  const wanted =
    requested === undefined
      ? undefined
      : readRequested(
          requested ?? {},
          new Set([
            ...current,
            ...converted,
            ...optionList(previous.options),
            ...optionList(previous.retired_options),
          ]),
        );
  return labelsOfKeptOptions(next, current, wanted, previous);
}
