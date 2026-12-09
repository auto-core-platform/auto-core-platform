export interface OpenPickerlOrderRow {
  id: string;
  order_number: string;
  site_id: string | null;
  site?: { name: string } | null;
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
  };
}
