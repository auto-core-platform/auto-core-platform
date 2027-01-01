import type { Prisma } from '@prisma/client';
import { ONLINE_ORDER_FACTS_SELECT } from './workshop-estimate-online-order.js';
import {
  WORKSHOP_LINE_ITEM_ORDER,
  WORKSHOP_TASK_ORDER,
} from './workshop-line-item-order.js';

export const ORDER_FOR_ESTIMATE_SELECT = {
  id: true,
  site_id: true,
  ...ONLINE_ORDER_FACTS_SELECT,
  order_number: true,
  odometer: true,
  customer: true,
  bill_to_customer: true,
  approver_kind: true,
  approver_customer: true,
  service_advisor: { select: { name: true, is_active: true } },
  vehicle: {
    select: { make: true, model: true, year: true, vin: true, plate: true },
  },
  tasks: {
    orderBy: WORKSHOP_TASK_ORDER,
    select: {
      id: true,
      title: true,
      is_mandatory: true,
      cost_bearer: true,
      line_items: {
        orderBy: WORKSHOP_LINE_ITEM_ORDER,
        select: {
          id: true,
          type: true,
          item_no: true,
          description: true,
          quantity: true,
          is_fixed_price: true,
          unit_price: true,
          gross_unit_price: true,
          line_discount_type: true,
          line_discount_value: true,
          tax_rate: true,
          part_execution_status: true,
          fitment_notes: true,
          fitment_confirmed_at: true,
          free_of_charge: true,
          package_version_id: true,
          cost_bearer: true,
          customer_share_pct: true,
        },
      },
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

export type OrderForEstimate = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_FOR_ESTIMATE_SELECT;
}>;

export type EstimateDbClient = Pick<Prisma.TransactionClient, 'workshopOrder'>;
