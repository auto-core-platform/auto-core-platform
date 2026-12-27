import { UnprocessableEntityException } from '@nestjs/common';
import { CustomFieldType } from '@prisma/client';
import {
  CUSTOM_FIELD_KEY_INVALID_CODE,
  CUSTOM_FIELD_NUMBER_INVALID_CODE,
  CUSTOM_FIELD_SELECT_OPTIONS_REQUIRED_CODE,
  CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED_CODE,
  CUSTOM_FIELD_VALUE_INVALID_CODE,
  MAX_CUSTOM_FIELD_KEY_LENGTH,
  MAX_CUSTOM_FIELD_SELECT_OPTIONS,
  MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH,
  MAX_CUSTOM_FIELD_TEXT_LENGTH,
  RESERVED_CUSTOM_FIELD_KEYS,
} from './custom-fields.constants.js';

export type CustomFieldDefinitionLike = {
  key: string;
  type: CustomFieldType;
  options: unknown;
  /** No longer offered; only the list filter accepts them. */
  retired_options?: unknown;
  archived: boolean;
};

export type CustomFieldScalar = string | number | boolean;

const KEY_SLUG_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const DERIVED_KEY_PREFIX = 'feld';
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function transliterateKey(raw: string): string {
  return raw
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

/** Checks a key typed by hand; it is stored as typed, apart from case, umlauts, spaces and hyphens. */
export function normalizeCustomFieldKey(raw: string): string {
  const normalized = transliterateKey(raw).replace(/[\s-]+/g, '_');

  if (!KEY_SLUG_PATTERN.test(normalized)) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_KEY_INVALID_CODE,
      message:
        'Custom field key must be a lowercase slug of at most 64 characters starting with a letter (a-z, 0-9, _).',
    });
  }
  return normalized;
}

/** Derives a valid key from any label; a key another field holds gets a number appended. */
export function deriveCustomFieldKey(
  label: string,
  takenKeys: ReadonlySet<string>,
): string {
  const slug = transliterateKey(label)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const base = /^[a-z]/.test(slug)
    ? slug
    : [DERIVED_KEY_PREFIX, slug].filter(Boolean).join('_');

  for (let attempt = 1; ; attempt += 1) {
    const suffix = attempt === 1 ? '' : `_${attempt}`;
    const stem = base
      .slice(0, MAX_CUSTOM_FIELD_KEY_LENGTH - suffix.length)
      .replace(/_$/, '');
    const key = `${stem}${suffix}`;
    if (!takenKeys.has(key)) {
      return key;
    }
  }
}

export function validateSelectOptions(
  type: CustomFieldType,
  options: unknown,
): string[] | null {
  if (type !== CustomFieldType.SELECT) {
    return null;
  }
  if (!Array.isArray(options) || options.length === 0) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_SELECT_OPTIONS_REQUIRED_CODE,
      message: 'SELECT custom fields require at least one option.',
    });
  }
  if (options.length > MAX_CUSTOM_FIELD_SELECT_OPTIONS) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_VALUE_INVALID_CODE,
      message: `SELECT custom fields support at most ${MAX_CUSTOM_FIELD_SELECT_OPTIONS} options.`,
    });
  }

  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of options) {
    if (typeof raw !== 'string') {
      throw new UnprocessableEntityException({
        code: CUSTOM_FIELD_VALUE_INVALID_CODE,
        message: 'SELECT options must be non-empty strings.',
      });
    }
    const trimmed = raw.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH
    ) {
      throw new UnprocessableEntityException({
        code: CUSTOM_FIELD_VALUE_INVALID_CODE,
        message: `Each SELECT option must be between 1 and ${MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH} characters.`,
      });
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      cleaned.push(trimmed);
    }
  }
  return cleaned;
}

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function validateTextValue(key: string, value: unknown): string {
  if (typeof value !== 'string') {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_VALUE_INVALID_CODE,
      message: `Custom field "${key}" expects a text string.`,
    });
  }
  if (value.length > MAX_CUSTOM_FIELD_TEXT_LENGTH) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_VALUE_INVALID_CODE,
      message: `Custom field "${key}" exceeds max length of ${MAX_CUSTOM_FIELD_TEXT_LENGTH}.`,
    });
  }
  return value;
}

function validateSelectValue(
  def: CustomFieldDefinitionLike,
  value: unknown,
): string {
  const options = Array.isArray(def.options)
    ? def.options.filter((item): item is string => typeof item === 'string')
    : [];
  if (typeof value !== 'string' || !options.includes(value)) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_VALUE_INVALID_CODE,
      message: `Custom field "${def.key}" must be one of the configured options.`,
    });
  }
  return value;
}

export function validateSingleValue(
  def: CustomFieldDefinitionLike,
  value: unknown,
): CustomFieldScalar {
  switch (def.type) {
    case CustomFieldType.TEXT:
      return validateTextValue(def.key, value);
    case CustomFieldType.NUMBER:
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new UnprocessableEntityException({
          code: CUSTOM_FIELD_NUMBER_INVALID_CODE,
          message: `Custom field "${def.key}" expects a number such as 1200 or 12.5.`,
        });
      }
      return value;
    case CustomFieldType.DATE:
      if (typeof value !== 'string' || !isValidIsoCalendarDate(value)) {
        throw new UnprocessableEntityException({
          code: CUSTOM_FIELD_VALUE_INVALID_CODE,
          message: `Custom field "${def.key}" expects a valid YYYY-MM-DD date.`,
        });
      }
      return value;
    case CustomFieldType.BOOLEAN:
      if (typeof value !== 'boolean') {
        throw new UnprocessableEntityException({
          code: CUSTOM_FIELD_VALUE_INVALID_CODE,
          message: `Custom field "${def.key}" expects a boolean.`,
        });
      }
      return value;
    case CustomFieldType.SELECT:
      return validateSelectValue(def, value);
  }
}

export function asPlainRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function requireActiveDefinition(
  byKey: ReadonlyMap<string, CustomFieldDefinitionLike>,
  key: string,
): CustomFieldDefinitionLike {
  const def = byKey.get(key);
  if (!def || def.archived) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED_CODE,
      message: `Custom field "${key}" does not exist or is archived.`,
    });
  }
  return def;
}

export function validateAndMergeCustomFieldValues(
  definitions: readonly CustomFieldDefinitionLike[],
  existingRaw: unknown,
  incomingRaw: Record<string, unknown>,
): Record<string, CustomFieldScalar> {
  const byKey = new Map(definitions.map((def) => [def.key, def]));
  const result: Record<string, CustomFieldScalar> = {};

  for (const [key, val] of Object.entries(asPlainRecord(existingRaw))) {
    if (
      typeof val === 'string' ||
      typeof val === 'number' ||
      typeof val === 'boolean'
    ) {
      result[key] = val;
    }
  }

  for (const [key, rawValue] of Object.entries(incomingRaw)) {
    const def = requireActiveDefinition(byKey, key);
    // A field created before the key was reserved: its value belongs to the system.
    if (RESERVED_CUSTOM_FIELD_KEYS.has(key)) {
      continue;
    }
    if (rawValue === null || rawValue === undefined || rawValue === '') {
      delete result[key];
      continue;
    }
    // A stored SELECT value whose option was removed may be sent back unchanged.
    if (def.type === CustomFieldType.SELECT && result[key] === rawValue) {
      continue;
    }
    result[key] = validateSingleValue(def, rawValue);
  }

  return result;
}

export function filterVisibleCustomFieldValues(
  rawValues: unknown,
  activeDefinitions: ReadonlyArray<{ key: string }>,
): Record<string, CustomFieldScalar> {
  const activeKeys = new Set(activeDefinitions.map((d) => d.key));
  const visible: Record<string, CustomFieldScalar> = {};
  for (const [key, val] of Object.entries(asPlainRecord(rawValues))) {
    if (
      activeKeys.has(key) &&
      (typeof val === 'string' ||
        typeof val === 'number' ||
        typeof val === 'boolean')
    ) {
      visible[key] = val;
    }
  }
  return visible;
}

export function omitCustomFields<T extends { custom_fields?: unknown }>(
  obj: T,
): Omit<T, 'custom_fields'> {
  const copy = { ...obj };
  delete copy.custom_fields;
  return copy;
}
