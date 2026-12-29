export const vehicleDefaults: Readonly<Record<string, unknown>> = {
  // The photo gallery of a stock vehicle loads on the stock detail and the vehicle file.
  '/api/vehicle-stock/:id/photos': [],

  // AUT-3886: the vehicle file asks for the work the customer declined; none was.
  '/api/workshop/vehicles/:id/declined-work': [],
}
