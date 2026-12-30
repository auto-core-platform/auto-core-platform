import { serializeField, serializeGroup } from '../soap/soap-response.js';
import { axleValue } from '../../../tyre-storage/tyre-set-wheel-summary.js';
import { parseTyreDimension } from './depot-dimension.js';
import { DEPOT_VALUE_LISTS, rimTypeLabel } from './depot-values.js';
import type { DepotOrderView, DepotWheelView } from './depot-view.js';

const strings = (name: string, values: readonly string[]) =>
  serializeGroup(
    name,
    values.map((value) => serializeField('string', value)),
  );

const optional = (name: string, value: string | number | null | undefined) =>
  value === null || value === undefined
    ? []
    : [serializeField(name, String(value))];

function wheel(name: 'Left' | 'Right', view: DepotWheelView): string {
  return serializeGroup(name, [
    serializeField('DOT', view.dot),
    ...optional('ProfileDepth', view.profileDepth),
    strings('Damages', view.damages),
  ]);
}

/** Each axle reports its own specification; most sets have one for both. */
function axle(
  order: DepotOrderView,
  position: 'FL' | 'RL',
  left: DepotWheelView,
  right: DepotWheelView,
) {
  const dimension = parseTyreDimension(axleValue(order.dimension, position));
  return [
    wheel('Left', left),
    wheel('Right', right),
    serializeGroup('TireSpecifications', [
      ...optional('Width', dimension?.width),
      ...optional('WidthHeightRatio', dimension?.ratio),
      ...optional('Diameter', dimension?.diameter),
      serializeField('Manufacturer', axleValue(order.brand, position) ?? ''),
      serializeField('Model', axleValue(order.model, position) ?? ''),
      ...optional('LoadCapacity', dimension?.loadCapacity),
      serializeField('SpeedIndex', dimension?.speedIndex ?? ''),
      serializeField('Type', ''),
      serializeField('ReinforcementType', ''),
    ]),
    serializeGroup('RimSpecifications', [
      serializeField('Type', rimTypeLabel(order.rimType)),
      serializeField('Manufacturer', ''),
      serializeField('Style', ''),
    ]),
  ];
}

function wheelSet(order: DepotOrderView): string {
  const { FL, FR, RL, RR } = order.wheels;
  return serializeGroup('Wheels', [
    serializeGroup('Front', axle(order, 'FL', FL, FR)),
    serializeGroup('Back', axle(order, 'RL', RL, RR)),
    serializeField('AllowDivergentAxleSpecifications', 'false'),
    serializeField('AdditionalDamageNotes', order.damageNotes),
    ...Object.entries(DEPOT_VALUE_LISTS).map(([name, values]) =>
      strings(name, values),
    ),
    serializeGroup('TireModelLookupValues', []),
  ]);
}

const isoDate = (date: Date | null) => (date ? date.toISOString() : '');

/** WSDL `DepotOrder` (`name` is the element name, which differs for the nested stored order). */
export function serializeDepotOrder(
  order: DepotOrderView,
  name = 'DepotOrder',
): string {
  return serializeGroup(name, [
    serializeField('Id', order.id),
    serializeField('Number', order.number),
    serializeField('Name', order.label),
    serializeField('Date', isoDate(order.createdAt)),
    serializeField('StorageCode', order.storageCode),
    serializeField('StorageSuggestion', ''),
    serializeField('StorageChangeDate', isoDate(order.storageChangedAt)),
    serializeField('Type', order.season),
    serializeGroup('Customer', [
      serializeField('Number', ''),
      serializeField('Name', order.customerName),
    ]),
    serializeGroup('Vehicle', [
      serializeField('VIN', order.vehicle?.vin ?? ''),
      serializeField('LicensePlate', order.vehicle?.plate ?? ''),
      serializeField('Model', order.vehicle?.model ?? ''),
    ]),
    wheelSet(order),
    serializeField('Notes', order.notes ?? ''),
    ...(order.related
      ? [serializeDepotOrder(order.related, 'StoredRelatedDepotOrder')]
      : []),
    serializeField(
      'AllowRemoveFromStorage',
      String(order.allowRemoveFromStorage),
    ),
  ]);
}

/** WSDL `DepotOrderStorageInfo` of `GetDepotOrderStorageInfo`. */
export function serializeDepotStorageInfo(
  storage: { code: string; name: string },
  orders: readonly DepotOrderView[],
): string {
  return serializeGroup('DepotOrderStorageInfo', [
    serializeField('Code', storage.code),
    serializeField('DescriptiveCode', storage.code),
    serializeField('Name', storage.name),
    serializeGroup(
      'LineItems',
      orders.map((order) =>
        serializeGroup('DepotOrderStorageInfoLineItem', [
          serializeDepotOrder(order),
        ]),
      ),
    ),
  ]);
}
