import { useSearchParams } from 'react-router-dom'

/** The e-invoice open in the review dialog is in the address of the bill list. */
const PARAM = 'eInvoice'

export function useReviewParam() {
  const [searchParams, setSearchParams] = useSearchParams()
  return {
    reviewId: searchParams.get(PARAM),
    /** Link target that opens the dialog and keeps the filters of the list. */
    reviewLink: (receiptId: string) => {
      const next = new URLSearchParams(searchParams)
      next.set(PARAM, receiptId)
      return { search: next.toString() }
    },
    closeReview: () =>
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.delete(PARAM)
          return next
        },
        { replace: true },
      ),
  }
}
