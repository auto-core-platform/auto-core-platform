import type { SalesDelivery } from '@prisma/client';
import type { SalesDeliveryResponseDto } from './dto/sales-delivery-response.dto.js';

/** What `toSalesDeliveryResponse` needs, also for an include of the order's delivery. */
export const SALES_DELIVERY_SELECT = {
  id: true,
  sales_order_id: true,
  delivery_number: true,
  delivery_date: true,
  picked_up_by: true,
} as const;

export function toSalesDeliveryResponse(
  delivery: Pick<SalesDelivery, keyof typeof SALES_DELIVERY_SELECT>,
): SalesDeliveryResponseDto {
  return {
    id: delivery.id,
    sales_order_id: delivery.sales_order_id,
    delivery_number: delivery.delivery_number,
    delivery_date: delivery.delivery_date.toISOString().slice(0, 10),
    picked_up_by: delivery.picked_up_by,
  };
}
