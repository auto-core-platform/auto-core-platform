/** One set on a picking list: the contract's `PickingLineItem`. */
export type PickingLineView = {
  /** The outbound assignment id: the stable contract line `Id`. */
  id: string;
  setNumber: string;
  setLabel: string;
  rackCode: string;
  rackName: string;
  binLabel: string | null;
  plate: string | null;
  orderNumber: string;
  /** Appointment start, ISO instant (sort key) and site-local `HH:mm`. */
  startsAt: string;
  time: string;
  /** When the order-linked checkout was posted; null while the set is still to pick. */
  pickedAt: string | null;
};

/** One dated list of one tyre warehouse: the contract's `PickingList`. */
export type PickingListView = {
  number: string;
  /** Site-local day `YYYY-MM-DD`. */
  date: string;
  kind: 'today' | 'next';
  warehouseName: string;
  lines: PickingLineView[];
  /** Lines already picked (whole sets). */
  picked: number;
};
