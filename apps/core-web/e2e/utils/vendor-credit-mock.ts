/** AUT-2779: the answer of `GET /api/vendor-credit-notes` for a supplier without credit. */
export const NO_VENDOR_CREDITS = {
  data: [],
  meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false },
  open_total: '0.00',
}
