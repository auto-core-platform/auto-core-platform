/** AUT-4509: the contract card of a purchase with no answers and no printed version. */
export const EMPTY_PURCHASE_CONTRACT = {
  details: {
    payment_way: null,
    loan_open: null,
    loan_bank: null,
    loan_amount: null,
    known_accidents: null,
    known_defects: null,
    key_count: null,
    handed_over_documents: null,
  },
  versions: [],
  up_to_date: false,
  signed_copy: null,
};
