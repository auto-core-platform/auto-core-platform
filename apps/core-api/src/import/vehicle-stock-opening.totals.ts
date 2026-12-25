import { ImportRowAction, Prisma } from '@prisma/client';
import { daysInStock } from '../vehicle-stock/vehicle-stock-reports.math.js';
import type { CostPayload } from './vehicle-stock-opening-cost.logic.js';
import type { OpeningPayload } from './vehicle-stock-opening.logic.js';
import type {
  DryRunRowResult,
  ImportJobTotals,
  ImportVehicleStockTotals,
} from './import.types.js';

type Car = {
  site_code: string;
  inventory_role: string;
  tax_basis: string;
  purchase_price: Prisma.Decimal;
  net_value: Prisma.Decimal;
};

function created<T>(rows: DryRunRowResult[]): T[] {
  return rows
    .filter((row) => row.action === ImportRowAction.CREATE)
    .map((row) => row.normalized as unknown as T);
}

function groupCars(cars: Car[]): ImportVehicleStockTotals['groups'] {
  const groups = new Map<
    string,
    Car & { count: number; without_price: number }
  >();
  for (const car of cars) {
    const key = [car.site_code, car.inventory_role, car.tax_basis].join('|');
    const group = groups.get(key) ?? {
      ...car,
      purchase_price: new Prisma.Decimal(0),
      net_value: new Prisma.Decimal(0),
      count: 0,
      without_price: 0,
    };
    group.purchase_price = group.purchase_price.add(car.purchase_price);
    group.net_value = group.net_value.add(car.net_value);
    group.count += 1;
    group.without_price += car.purchase_price.isZero() ? 1 : 0;
    groups.set(key, group);
  }
  return [...groups.keys()].sort().map((key) => {
    const group = groups.get(key)!;
    return {
      site_code: group.site_code,
      inventory_role: group.inventory_role,
      tax_basis: group.tax_basis,
      count: group.count,
      purchase_price: group.purchase_price.toFixed(2),
      net_value: group.net_value.toFixed(2),
      without_price: group.without_price,
    };
  });
}

/** Number and value by site, kind and tax scheme, to compare with the old system before apply. */
export function addOpeningTotals(
  totals: ImportJobTotals,
  rows: DryRunRowResult[],
  cutoverDate: string,
): ImportJobTotals {
  const payloads = created<
    OpeningPayload & { vin: string | null; site_code: string }
  >(rows);
  const cars = payloads.map((payload) => ({
    site_code: payload.site_code,
    inventory_role: payload.inventory_role,
    tax_basis: payload.tax_basis,
    purchase_price: new Prisma.Decimal(payload.purchase_price),
    net_value: new Prisma.Decimal(payload.net_value),
  }));
  const asOf = new Date(`${cutoverDate}T12:00:00.000Z`);
  return {
    ...totals,
    vehicle_stock: {
      groups: groupCars(cars),
      cars_without_price: payloads
        .filter((payload) => Number(payload.purchase_price) === 0)
        .map((payload) => ({
          external_id: payload.external_id,
          vin: payload.vin,
          days_in_stock:
            daysInStock(
              new Date(`${payload.received_on}T12:00:00.000Z`),
              asOf,
            ) ?? 0,
        })),
    },
  };
}

/** The same groups for the cars a cost file touches, with its rows added to the net value. */
export function addOpeningCostTotals(
  totals: ImportJobTotals,
  rows: DryRunRowResult[],
): ImportJobTotals {
  const cars = new Map<string, Car>();
  for (const payload of created<CostPayload>(rows)) {
    const car = cars.get(payload.purchase_id) ?? {
      site_code: payload.site_code,
      inventory_role: payload.inventory_role,
      tax_basis: payload.tax_basis,
      purchase_price: new Prisma.Decimal(payload.purchase_price),
      net_value: new Prisma.Decimal(payload.net_value_before),
    };
    car.net_value = car.net_value.add(payload.amount);
    cars.set(payload.purchase_id, car);
  }
  return {
    ...totals,
    vehicle_stock: {
      groups: groupCars([...cars.values()]),
      cars_without_price: [],
    },
  };
}
