export interface OpenPickerlOrderRow {
  id: string;
  order_number: string;
  site_id: string | null;
  site?: { name: string } | null;
  scheduled_start_at?: Date | null;
  pickerl_task_id?: string | null;
  pickerl_task_status?: string | null;
}

/** The open §57a order of a vehicle as the API returns it, with the site it lives at. */
export function toOpenPickerlOrder(
  order: OpenPickerlOrderRow,
  activeSiteId: string | null,
) {
  return {
    id: order.id,
    order_number: order.order_number,
    site_id: order.site_id,
    site_name: order.site?.name ?? null,
    is_active_site: order.site_id === activeSiteId,
    scheduled_start_at: order.scheduled_start_at?.toISOString() ?? null,
    ...('pickerl_task_id' in order
      ? {
          pickerl_task_id: order.pickerl_task_id ?? null,
          pickerl_task_status: order.pickerl_task_status ?? null,
        }
      : {}),
  };
}
