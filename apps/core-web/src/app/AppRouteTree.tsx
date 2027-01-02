import * as React from 'react'
import { Navigate, Route, useLocation } from 'react-router-dom'
import { SalesInvoiceNewRedirect } from '@/pages/sales/invoice-order-picker-state'
import { APP_ROUTE_PATHS, INVENTORY_ITEM_ALIAS_PATH, MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { isAgentSupervisionEnabled } from '@/lib/runtime-flags'
import { PageLoader } from '@/components/ui/PageLoader'
import * as Lazy from './lazy-app-pages'
import { HrIndexRedirect } from '@/pages/hr/HrIndexRedirect'
import { AnimatedRouteTreeShell } from './AnimatedRouteTreeShell'
import { LazyNamespaceLayout } from '@/features/i18n/LazyNamespaceLayout'
import { WorkshopNamespaceLayout } from '@/features/workshop/WorkshopNamespaceLayout'
import { CapabilityGate } from '@/components/CapabilityGate'
import { LightDocumentRoute } from '@/components/theme/LightDocumentRoute'
import { useAuthSession } from '@/api/auth-session'
import { AccessLoadFailed } from '@/access/AccessLoadFailed'
import { NoAccessState } from '@/access/NoAccessState'
import { RequirePermission } from '@/access/RequirePermission'
import { can } from '@/access/access'
import { canOpenTyrePrepareList } from '@/features/actions/action-role-predicates'
import { useAccess } from '@/access/use-access'
import { RoleLandingRedirect } from '@/lib/post-login-path'

/** Old `/purchase-invoices/new` (PO "create bill" links): the bill form now lives at `/purchase-bills/new`. */
function PurchaseInvoiceNewRedirect() {
  const { search } = useLocation()
  return <Navigate to={`${APP_ROUTE_PATHS.purchaseBillNew}${search}`} replace />
}

/** The prepare list exists only while the site setting is on and the member may read tyre sets. */
function TyrePrepareGate({ children }: { children: React.ReactNode }) {
  const sessionQuery = useAuthSession()
  const access = useAccess()
  if (access.failed) return <AccessLoadFailed />
  if (sessionQuery.isPending || !access.ready) return <PageLoader />
  const allowed = sessionQuery.data?.tyrePrepareListEnabled === true && canOpenTyrePrepareList(access)
  if (allowed) return <>{children}</>
  // The feature is on but the member may not read tyre sets: say so instead of "page not found".
  return sessionQuery.data?.tyrePrepareListEnabled === true ? <NoAccessState /> : <Lazy.NotFoundPage />
}

function BankReconciliationGate({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  const sessionQuery = useAuthSession()
  const access = useAccess()
  if (access.failed) return <AccessLoadFailed />
  if (sessionQuery.isPending || !access.ready) return <PageLoader />
  const session = sessionQuery.data
  if (session?.bankReconciliationEnabled !== true) return <>{fallback}</>
  return can(access, 'bank_reconciliation.read') ? <>{children}</> : <NoAccessState />
}

/** Flag off: the page does not exist. */
function DunningGate({ children }: { children: React.ReactNode }) {
  const sessionQuery = useAuthSession()
  const access = useAccess()
  if (access.failed) return <AccessLoadFailed />
  if (sessionQuery.isPending || !access.ready) return <PageLoader />
  if (sessionQuery.data?.dunningEnabled !== true) return <Lazy.NotFoundPage />
  return can(access, 'finance.dunning.run') ? <>{children}</> : <NoAccessState />
}

function OnlineBookingRequestsGate({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  const sessionQuery = useAuthSession()
  const access = useAccess()
  if (access.failed) return <AccessLoadFailed />
  if (sessionQuery.isPending || !access.ready) return <PageLoader />
  // Not tied to the feature flag: decided requests stay under retention, so their Sperrvermerk must stay reachable.
  return can(access, 'online_booking.request.read') ? <>{children}</> : <>{fallback}</>
}

export function AppRoutes() {
  const { search, hash } = useLocation()

  return (
    <AnimatedRouteTreeShell>
              <Route path={APP_ROUTE_PATHS.home} element={<RoleLandingRedirect />} />
              <Route
                path={APP_ROUTE_PATHS.vehicleStockAlias}
                element={<Navigate to={APP_ROUTE_PATHS.vehicleStock} replace />}
              />
              <Route
                path={APP_ROUTE_PATHS.financeInvoices}
                element={<Navigate to={APP_ROUTE_PATHS.salesInvoices} replace />}
              />
              <Route
                path={APP_ROUTE_PATHS.invoicesLegacy}
                element={<Navigate to={APP_ROUTE_PATHS.salesInvoices} replace />}
              />
              <Route element={<LazyNamespaceLayout namespaces={['inventory']} />}>
                <Route path={APP_ROUTE_PATHS.inventory} element={<RequirePermission anyOf={['stock.read']}><Lazy.InventoryList /></RequirePermission>} />
                <Route element={<Lazy.InventoryItemIdGuard />}>
                  <Route
                    path={INVENTORY_ITEM_ALIAS_PATH}
                    element={<Navigate to={{ pathname: 'ledger', search, hash }} replace />}
                  />
                  <Route path={APP_ROUTE_PATHS.inventoryLedger} element={<Lazy.InventoryLedgerPage />} />
                </Route>
                <Route path={APP_ROUTE_PATHS.inventoryValue} element={<RequirePermission anyOf={['stock.valuation.read']}><Lazy.InventoryValuePage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.inventoryCounts} element={<Lazy.InventoryCountList />} />
                <Route path={APP_ROUTE_PATHS.inventoryCountDetail} element={<Lazy.InventoryCountDetail />} />
                <Route path={APP_ROUTE_PATHS.stockTransfers} element={<RequirePermission anyOf={['stock.transfer.read']}><Lazy.StockTransferList /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.stockTransferDetail} element={<Lazy.StockTransferDetail />} />
                <Route path={APP_ROUTE_PATHS.tyreStorage} element={<RequirePermission anyOf={['tyre.set.read']}><Lazy.TyreStorageListPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.tyreStoragePrepare} element={<TyrePrepareGate><Lazy.TyrePreparePage /></TyrePrepareGate>} />
                <Route
                  path={APP_ROUTE_PATHS.tyreStoragePreparePrint}
                  element={<TyrePrepareGate><LightDocumentRoute><Lazy.TyrePreparePrintPage /></LightDocumentRoute></TyrePrepareGate>}
                />
                <Route path={APP_ROUTE_PATHS.tyreStorageDetail} element={<Lazy.TyreSetDetailPage />} />
              </Route>
              <Route path={APP_ROUTE_PATHS.dashboard} element={<Lazy.DashboardPage />} />
              <Route element={<LazyNamespaceLayout namespaces={['vehicles']} />}>
                <Route path={APP_ROUTE_PATHS.vehicles} element={<RequirePermission anyOf={['vehicle.read']}><Lazy.VehicleList /></RequirePermission>} />
                <Route
                  path={APP_ROUTE_PATHS.vehiclePickerlDue}
                  element={
                    <CapabilityGate
                      capability={['pickerl57a', 'huAu']}
                      fallback={<Lazy.NotFoundPage />}
                      loadingFallback={<PageLoader />}
                    >
                      <RequirePermission anyOf={['vehicle.pickerl.read']}>
                        <React.Suspense fallback={<PageLoader />}>
                          <Lazy.PickerlDueList />
                        </React.Suspense>
                      </RequirePermission>
                    </CapabilityGate>
                  }
                />
                <Route
                  path={APP_ROUTE_PATHS.vehicleOpenCampaigns}
                  element={
                    <RequirePermission anyOf={['vehicle.notice.plan']}>
                      <React.Suspense fallback={<PageLoader />}>
                        <Lazy.OpenCampaignsList />
                      </React.Suspense>
                    </RequirePermission>
                  }
                />
                <Route
                  path={APP_ROUTE_PATHS.vehicleOldPayers}
                  element={
                    <RequirePermission anyOf={['vehicle.party.manage']}>
                      <React.Suspense fallback={<PageLoader />}>
                        <Lazy.OldPayersList />
                      </React.Suspense>
                    </RequirePermission>
                  }
                />
                <Route
                  path={APP_ROUTE_PATHS.vehicleGewaehrleistungDue}
                  element={
                    <RequirePermission anyOf={['vehicle_stock.gewaehrleistung.read']}>
                      <React.Suspense fallback={<PageLoader />}>
                        <Lazy.GewaehrleistungDueList />
                      </React.Suspense>
                    </RequirePermission>
                  }
                />
                <Route path={APP_ROUTE_PATHS.vehicleDetail} element={<RequirePermission anyOf={['vehicle.read']}><Lazy.VehicleDetail /></RequirePermission>} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['vehicleStock', 'vehicles']} />}>
                <Route path={APP_ROUTE_PATHS.vehicleStock} element={<RequirePermission anyOf={['vehicle_stock.read']}><Lazy.VehicleStockList /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockArrival} element={<RequirePermission anyOf={['vehicle_stock.update']}><Lazy.ArrivalCheckPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockTransportDamages} element={<RequirePermission anyOf={['vehicle_stock.read']}><Lazy.TransportDamagesPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleOrders} element={<RequirePermission anyOf={['vehicle_order.read']}><Lazy.VehicleOrderList /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleOrderNew} element={<RequirePermission anyOf={['vehicle_order.create']}><Lazy.VehicleOrderPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleOrderDetail} element={<RequirePermission anyOf={['vehicle_order.read']}><Lazy.VehicleOrderPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockReports} element={<RequirePermission anyOf={['vehicle_stock.report.read']}><Lazy.VehicleStockReportsPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockPurchaseNew} element={<RequirePermission anyOf={['vehicle_purchase.create']}><Lazy.VehiclePurchasePage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockPurchaseDetail} element={<RequirePermission anyOf={['vehicle_purchase.read']}><Lazy.VehiclePurchasePage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockSaleNew} element={<RequirePermission anyOf={['vehicle_sale.create']}><Lazy.VehicleSalePage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockSaleDetail} element={<RequirePermission anyOf={['vehicle_sale.read']}><Lazy.VehicleSalePage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockListing} element={<RequirePermission anyOf={['vehicle_stock.listing.read']}><Lazy.VehicleListingEditorPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vehicleStockDetail} element={<RequirePermission anyOf={['vehicle_stock.read']}><Lazy.VehicleStockDetail /></RequirePermission>} />
              </Route>
              {/* The signature block reused from the loaner protocol reads `workshop` texts. */}
              <Route element={<LazyNamespaceLayout namespaces={['vehicleStock', 'vehicles', 'workshop']} />}>
                <Route path={APP_ROUTE_PATHS.vehicleTestDrivePrint} element={<RequirePermission anyOf={['vehicle_sale.read']}><LightDocumentRoute><Lazy.TestDrivePrintPage /></LightDocumentRoute></RequirePermission>} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['reports']} />}>
                <Route path={APP_ROUTE_PATHS.workshopKpiReports} element={<RequirePermission anyOf={['report.workshop_kpi.read']}><Lazy.WorkshopKpiReportsPage /></RequirePermission>} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['agent']} />}>
                <Route
                  path={APP_ROUTE_PATHS.agentSupervision}
                  element={
                    isAgentSupervisionEnabled() ? (
                      <Lazy.AgentSupervisionPage />
                    ) : (
                      <Navigate to={APP_ROUTE_PATHS.home} replace />
                    )
                  }
                />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['customers']} />}>
                <Route path={APP_ROUTE_PATHS.customers} element={<Lazy.CustomerList />} />
                <Route path={APP_ROUTE_PATHS.customerDetail} element={<Lazy.CustomerDetail />} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['sales']} />}>
                <Route path={APP_ROUTE_PATHS.salesOrders} element={<Lazy.SalesOrderList />} />
                <Route path={APP_ROUTE_PATHS.salesOrderNew} element={<RequirePermission anyOf={['sales.order.create']}><Lazy.SalesOrderCreate /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.salesOrderDetail} element={<Lazy.SalesOrderDetail />} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['sales', 'customers', 'settings']} />}>
                <Route path={APP_ROUTE_PATHS.salesInvoiceCollective} element={<RequirePermission anyOf={['invoice.collective.issue']}><Lazy.CollectiveInvoicePage /></RequirePermission>} />
                {/* Not tied to the feature flag: open deliveries must stay billable after it is switched off. */}
                <Route path={APP_ROUTE_PATHS.collectiveInvoices} element={<RequirePermission anyOf={['invoice.collective.issue']}><Lazy.CollectiveInvoiceOverviewPage /></RequirePermission>} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['sales', 'finance']} />}>
                <Route path={APP_ROUTE_PATHS.salesInvoiceNew} element={<SalesInvoiceNewRedirect />} />
                <Route path={APP_ROUTE_PATHS.salesInvoiceEdit} element={<Lazy.InvoiceDraftEditPage />} />
                <Route path={APP_ROUTE_PATHS.salesInvoiceDetail} element={<Lazy.InvoiceDetailPage />} />
                <Route path={APP_ROUTE_PATHS.salesInvoices} element={<Lazy.InvoiceListPage />} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['finance']} />}>
                <Route path={APP_ROUTE_PATHS.vendors} element={<RequirePermission anyOf={['vendor.read']}><Lazy.VendorList /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.vendorDetail} element={<RequirePermission anyOf={['vendor.read']}><Lazy.VendorDetail /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseOrders} element={<RequirePermission anyOf={['purchase.order.read']}><Lazy.PurchaseOrderList /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.supplierReturns} element={<RequirePermission anyOf={['purchase.order.read']}><Lazy.SupplierReturnList /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.supplierReturnDetail} element={<RequirePermission anyOf={['purchase.order.read']}><Lazy.SupplierReturnDetail /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseOrderNew} element={<RequirePermission anyOf={['purchase.order.create']}><Lazy.PurchaseOrderCreate /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseOrderWithoutOrder} element={<RequirePermission anyOf={['purchase.order.create']}><RequirePermission anyOf={['purchase.order.receive']}><Lazy.DirectReceiptPage /></RequirePermission></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseOrderDelivery} element={<RequirePermission anyOf={['purchase.order.receive']}><Lazy.DeliveryReceiptPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseOrderShortages} element={<RequirePermission anyOf={['parts.requisition.purchase']}><Lazy.PartsShortageQueue /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseOrderDetail} element={<RequirePermission anyOf={['purchase.order.read']}><Lazy.PurchaseOrderDetail /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseBills} element={<RequirePermission anyOf={['purchase.invoice.read']}><Lazy.PurchaseBillsPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseBillNew} element={<RequirePermission anyOf={['purchase.invoice.create']}><Lazy.PurchaseBillCreatePage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.purchaseBillDetail} element={<RequirePermission anyOf={['purchase.invoice.read']}><Lazy.PurchaseBillDetailPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.creditNotes} element={<RequirePermission anyOf={['credit_note.read']}><Lazy.CreditNotesPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.creditNoteDetail} element={<Lazy.CreditNoteDetailPage />} />
                <Route path={APP_ROUTE_PATHS.revenue} element={<RequirePermission anyOf={['finance.revenue_report.read']}><Lazy.RevenuePage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.grossProfit} element={<RequirePermission anyOf={['finance.gross_profit.read']}><Lazy.GrossProfitPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.receivables} element={<RequirePermission anyOf={['finance.receivables.read']}><Lazy.ReceivablesPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.dunning} element={<DunningGate><Lazy.DunningPage /></DunningGate>} />
                <Route path={APP_ROUTE_PATHS.recapitulativeStatement} element={<RequirePermission anyOf={['finance.receivables.read']}><Lazy.RecapitulativeStatementPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.paymentJournal} element={<RequirePermission anyOf={['finance.receivables.read']}><Lazy.PaymentJournalPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.cashBook} element={<RequirePermission anyOf={['cash_register.transfer.record']}><Lazy.CashBookPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.payables} element={<RequirePermission anyOf={['purchase.invoice.read']}><Lazy.PayablesPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.legacyOpenItems} element={<RequirePermission anyOf={['legacy_open_item.read']}><Lazy.LegacyOpenItemsPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.accountingExportReadiness} element={<RequirePermission anyOf={['accounting_export.preview']}><Lazy.AccountingExportReadinessPage /></RequirePermission>} />
                <Route
                  path={APP_ROUTE_PATHS.bankReconciliation}
                  element={
                    <BankReconciliationGate fallback={<Lazy.NotFoundPage />}>
                      <React.Suspense fallback={<PageLoader />}>
                        <Lazy.BankReconciliationPage />
                      </React.Suspense>
                    </BankReconciliationGate>
                  }
                />
                <Route path={APP_ROUTE_PATHS.purchaseInvoiceNew} element={<PurchaseInvoiceNewRedirect />} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['settings']} />}>
                <Route path={APP_ROUTE_PATHS.settings} element={<Lazy.SettingsPage />} />
                <Route path={APP_ROUTE_PATHS.settingsSection} element={<Lazy.SettingsPage />} />
                <Route path={APP_ROUTE_PATHS.settingsLegalEntitySection} element={<Lazy.SettingsPage />} />
              </Route>
              <Route path={APP_ROUTE_PATHS.hr} element={<Lazy.HrLayout />}>
                <Route index element={<HrIndexRedirect />} />
                <Route path="employees" element={<RequirePermission anyOf={['employee.read']}><Lazy.HrEmployeesPage /></RequirePermission>} />
                <Route path="clock" element={<Lazy.HrClockPage />} />
                <Route path="leave" element={<Lazy.HrLeavePage />} />
              </Route>
              <Route element={<LazyNamespaceLayout namespaces={['platform']} />}>
                <Route path={APP_ROUTE_PATHS.platformTenants} element={<Lazy.PlatformTenantsPage />} />
              </Route>
              <Route element={<WorkshopNamespaceLayout />}>
                <Route path={APP_ROUTE_PATHS.workshopEstimates} element={<RequirePermission anyOf={['workshop.estimate.read']}><Lazy.WorkshopEstimateList /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.workshopWarrantyClaims} element={<RequirePermission anyOf={['warranty_claim.read']}><Lazy.WarrantyClaimOverview /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.workshopIntake} element={<Lazy.IntakeDashboard />} />
                <Route path={APP_ROUTE_PATHS.workshopOrders} element={<Lazy.WorkshopOrderList />} />
                <Route
                  path={APP_ROUTE_PATHS.workshopPick}
                  element={<Navigate to={APP_ROUTE_PATHS.workshopPickList} replace />}
                />
                <Route path={APP_ROUTE_PATHS.workshopPickList} element={<Lazy.WorkshopPickList />} />
                <Route path={APP_ROUTE_PATHS.workshopPickToteSlip} element={<LightDocumentRoute><Lazy.WorkshopPickToteSlipPage /></LightDocumentRoute>} />
                <Route path={APP_ROUTE_PATHS.workshopBoard} element={<RequirePermission anyOf={['workshop.board.read']}><Lazy.WorkshopBoard /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.workshopPlanner} element={<RequirePermission anyOf={['workshop.planner.read']}><Lazy.WorkshopPlannerPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.workshopPlannerDayList} element={<RequirePermission anyOf={['workshop.planner.read']}><LightDocumentRoute><Lazy.PlannerDayListPage /></LightDocumentRoute></RequirePermission>} />
                <Route element={<LazyNamespaceLayout namespaces={['hr']} />}>
                  <Route path={APP_ROUTE_PATHS.workshopCapacity} element={<RequirePermission anyOf={['workshop.capacity.read']}><Lazy.WorkshopCapacityPage /></RequirePermission>} />
                </Route>
                <Route
                  path={APP_ROUTE_PATHS.workshopBookingRequests}
                  element={
                    <OnlineBookingRequestsGate fallback={<Lazy.NotFoundPage />}>
                      <Lazy.BookingRequestsPage />
                    </OnlineBookingRequestsGate>
                  }
                />
                <Route path={APP_ROUTE_PATHS.workshopLoanerVehicles} element={<RequirePermission anyOf={['loaner.vehicle.read']}><Lazy.LoanerVehiclesPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.workshopLoanerBookingPrint} element={<RequirePermission anyOf={['loaner.booking.read']}><LightDocumentRoute><Lazy.LoanerBookingPrintPage /></LightDocumentRoute></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.workshopLoanerWhoHad} element={<RequirePermission anyOf={['loaner.booking.read']}><LightDocumentRoute><Lazy.LoanerWhoHadPage /></LightDocumentRoute></RequirePermission>} />
                <Route
                  path={APP_ROUTE_PATHS.workshopOrderCheckIn}
                  element={<Lazy.WorkshopCheckInPage />}
                />
                <Route path={APP_ROUTE_PATHS.workshopOrderDetail} element={<Lazy.WorkshopOrderLayout />}>
                  <Route index element={<Lazy.WorkshopOrderDetails />} />
                  <Route path="garantie-kulanz" element={<Lazy.WorkshopOrderWarrantyClaims />} />
                </Route>
              </Route>
              <Route path="*" element={<Lazy.NotFoundPage />} />
    </AnimatedRouteTreeShell>
  )
}
export function MechanicRoutes() {
  return (
    <AnimatedRouteTreeShell>
              <Route element={<LazyNamespaceLayout namespaces={['inventory']} />}>
                <Route path={APP_ROUTE_PATHS.tyreStorage} element={<RequirePermission anyOf={['tyre.set.move']}><Lazy.MechanicTyreSearchPage /></RequirePermission>} />
                <Route path={APP_ROUTE_PATHS.tyreStoragePrepare} element={<TyrePrepareGate><div className="p-3 sm:p-6"><Lazy.TyrePreparePage /></div></TyrePrepareGate>} />
                <Route
                  path={APP_ROUTE_PATHS.tyreStoragePreparePrint}
                  element={<TyrePrepareGate><LightDocumentRoute><Lazy.TyrePreparePrintPage /></LightDocumentRoute></TyrePrepareGate>}
                />
              </Route>
              <Route element={<WorkshopNamespaceLayout />}>
                <Route path={MECHANIC_ROUTE_PATHS.queue} element={<Lazy.MechanicQueuePage />} />
                <Route path={MECHANIC_ROUTE_PATHS.leave} element={<Lazy.MechanicLeavePage />} />
                <Route path={MECHANIC_ROUTE_PATHS.times} element={<Lazy.MechanicTimesPage />} />
                <Route path={MECHANIC_ROUTE_PATHS.taskDetail} element={<Lazy.MechanicTaskDetailPage />} />
                <Route path={MECHANIC_ROUTE_PATHS.root} element={<Navigate to={MECHANIC_ROUTE_PATHS.queue} replace />} />
                <Route path={APP_ROUTE_PATHS.workshopOrderDetail} element={<Lazy.MechanicOrderPage />} />
                <Route path={APP_ROUTE_PATHS.tyreStorageDetail} element={<Lazy.TyreSetDetailPage />} />
              </Route>
              <Route path="*" element={<Lazy.NotFoundPage />} />
    </AnimatedRouteTreeShell>
  )
}
