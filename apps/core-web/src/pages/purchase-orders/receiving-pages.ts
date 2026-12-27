// One lazy chunk for the order and the delivery receipt (AUT-3300). A separate chunk for the delivery page splits the
// customers API off the startup bundle into one more file, which the startup budget does not allow.
export { default as DeliveryReceiptPage } from './DeliveryReceiptPage'
export { default as PurchaseOrderDetail } from './PurchaseOrderDetail'
