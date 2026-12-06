import type { TyreWheelPosition } from '@prisma/client';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { parseTyreDot } from '../../../tyre-measurement/tyre-dot.js';
import { ScannerBusinessError } from '../scanner-errors.js';
import { formatTyreDimension } from './depot-dimension.js';
import { rimTypeFromLabel, type RimTypeValue } from './depot-values.js';

type Node = Record<string, unknown>;

export const MISSING_PROFILE_DEPTH = 'A10602';
export const INVALID_DOT = 'A10603';

const MAX_TREAD_MM = 20;
const MAX_DAMAGES = 10;
const MAX_DAMAGE_LENGTH = 80;
const MAX_NOTE_LENGTH = 2000;
const MAX_DOT_LENGTH = 80;

/** Axle element and side element of the contract for each wheel position. */
const CONDITION_FIELDS: ReadonlyArray<readonly [string, TyreWheelPosition]> = [
  ['FrontLeft', 'FL'],
  ['FrontRight', 'FR'],
  ['BackLeft', 'RL'],
  ['BackRight', 'RR'],
];

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const node = (parent: Node, key: string): Node =>
  isNode(parent[key]) ? parent[key] : {};

function text(parent: Node, key: string): string | undefined {
  const value = parent[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Repeated `<string>` children of an `ArrayOfString`: one string, a list or an empty element. */
export function stringList(parent: Node, key: string): string[] {
  const group = parent[key];
  const raw = isNode(group) ? group['string'] : undefined;
  const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  return values
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

/** xsd boolean: `true`/`1`; anything else is false. */
export const readBoolean = (parent: Node, key: string): boolean => {
  const value = text(parent, key)?.toLowerCase();
  return value === 'true' || value === '1';
};

export type ConditionReading = {
  position: TyreWheelPosition;
  profileDepth: number;
  damages: string[];
};

export type ParsedConditions = {
  readings: ConditionReading[];
  note: string | undefined;
};

function parseProfileDepth(condition: Node): number {
  const raw = text(condition, 'ProfileDepth');
  const value = raw === undefined ? NaN : Number(raw.replace(',', '.'));
  if (!Number.isFinite(value) || value < 0 || value > MAX_TREAD_MM) {
    throw new ScannerBusinessError(
      MISSING_PROFILE_DEPTH,
      'Profile depth is missing or out of range.',
    );
  }
  return Math.round(value * 100) / 100;
}

function parseDamages(condition: Node): string[] {
  const damages = [...new Set(stringList(condition, 'Damages'))];
  if (
    damages.length > MAX_DAMAGES ||
    damages.some((d) => d.length > MAX_DAMAGE_LENGTH)
  ) {
    throw new BadRequestError('Damages exceed the allowed size.');
  }
  return damages;
}

/**
 * `RecordTireConditionsForDepotOrder` request: every tyre that is sent needs a profile depth (a nil one is a
 * type-1 error), and at least one tyre must be sent.
 */
export function parseConditions(request: Node): ParsedConditions {
  const readings = CONDITION_FIELDS.flatMap(([field, position]) => {
    const condition = request[field];
    if (condition === undefined) {
      return [];
    }
    const reading = isNode(condition) ? condition : {};
    return [
      {
        position,
        profileDepth: parseProfileDepth(reading),
        damages: parseDamages(reading),
      },
    ];
  });
  if (readings.length === 0) {
    throw new ScannerBusinessError(
      MISSING_PROFILE_DEPTH,
      'No tyre condition was sent.',
    );
  }
  const note = text(request, 'AdditionalDamageNotes');
  if (note && note.length > MAX_NOTE_LENGTH) {
    throw new BadRequestError('Damage notes are too long.');
  }
  return { readings, note };
}

export type ParsedSpecification = {
  brand?: string;
  model?: string;
  dimension?: string;
  rimType?: RimTypeValue;
  /** Per position FL, FR, RL, RR; undefined where the request sends none. */
  dots: Array<string | undefined>;
};

const DOT_SIDES = [
  ['Front', 'Left'],
  ['Front', 'Right'],
  ['Back', 'Left'],
  ['Back', 'Right'],
] as const;

function positiveInt(parent: Node, key: string): number | undefined {
  const raw = text(parent, key);
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new BadRequestError(`${key} must be a positive integer.`);
  }
  return value;
}

function parseDimension(spec: Node): string | undefined {
  const width = positiveInt(spec, 'Width');
  const ratio = positiveInt(spec, 'WidthHeightRatio');
  const diameter = positiveInt(spec, 'Diameter');
  const load = positiveInt(spec, 'LoadCapacity');
  const speed = text(spec, 'SpeedIndex');
  if (width === undefined && ratio === undefined && diameter === undefined) {
    return undefined;
  }
  if (width === undefined || ratio === undefined || diameter === undefined) {
    throw new BadRequestError('The tyre dimension is incomplete.');
  }
  return formatTyreDimension({
    width,
    ratio,
    diameter,
    loadCapacity: load ?? null,
    speedIndex: speed?.toUpperCase() ?? null,
  });
}

/** The specification of the front axle wins over the back axle: a set carries one brand, model and size. */
const firstText = (axles: Node[], pick: (axle: Node) => string | undefined) =>
  axles.map(pick).find((value) => value !== undefined);

function parseDot(value: string | undefined, now: Date): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    if (value.length > MAX_DOT_LENGTH) {
      throw new Error('too long');
    }
    parseTyreDot(value, now);
  } catch {
    throw new ScannerBusinessError(INVALID_DOT, 'The DOT code is not valid.');
  }
  return value;
}

/**
 * `RecordWheelSetSpecificationForDepotOrder` request. Everything is validated before anything is written, so an
 * invalid DOT or dimension changes nothing. A field that is not sent stays as it is.
 */
export function parseSpecification(
  request: Node,
  now: Date,
): ParsedSpecification {
  const front = node(request, 'Front');
  const back = node(request, 'Back');
  const axles = [front, back];
  const tires = axles.map((axle) => node(axle, 'TireSpecifications'));
  const rims = axles.map((axle) => node(axle, 'RimSpecifications'));
  const rimLabel = firstText(rims, (rim) => text(rim, 'Type'));
  const rimType =
    rimLabel === undefined ? undefined : (rimTypeFromLabel(rimLabel) ?? null);
  if (rimType === null) {
    throw new BadRequestError('Rim type is unknown.');
  }
  const dimensionSpec = tires.find(
    (spec) =>
      text(spec, 'Width') ??
      text(spec, 'WidthHeightRatio') ??
      text(spec, 'Diameter'),
  );
  return {
    brand: firstText(tires, (spec) => text(spec, 'Manufacturer')),
    model: firstText(tires, (spec) => text(spec, 'Model')),
    dimension: dimensionSpec ? parseDimension(dimensionSpec) : undefined,
    rimType,
    dots: DOT_SIDES.map(([axle, side]) =>
      parseDot(text(node(node(request, axle), side), 'DOT'), now),
    ),
  };
}
