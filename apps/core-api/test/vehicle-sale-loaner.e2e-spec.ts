import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-3982: a stock car that is lent out as a loaner is not invoiced, and a sold one leaves the fleet. */
describe('Vehicle sale of a loaner car (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const http = () => request(suite.app.getHttpServer());
  const auth = () => `Bearer ${suite.authToken}`;
  const get = (url: string) => http().get(url).set('Authorization', auth());
  const post = (url: string) => http().post(url).set('Authorization', auth());

  const inHours = (hours: number) =>
    new Date(Date.now() + hours * 3_600_000).toISOString();

  async function fleetCar(tag: string) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const vehicleId = received.vehicle_id as string;
    const fleet = await post('/api/workshop/loaner-vehicles')
      .send({ vehicleId, displayName: `Demo ${tag}` })
      .expect(201);
    return { vehicleId, loanerId: fleet.body.id as string };
  }

  async function reserve(loanerId: string, fromHours: number) {
    const booking = await post('/api/workshop/loaner-bookings')
      .send({
        loanerVehicleId: loanerId,
        customerId: suite.sellerCustomerId,
        plannedFrom: inHours(fromHours),
        plannedTo: inHours(fromHours + 24),
      })
      .expect(201);
    return booking.body.id as string;
  }

  const handOver = (bookingId: string) =>
    post(`/api/workshop/loaner-bookings/${bookingId}/hand-over`).send({
      odometerOut: 100,
      fuelOut: 50,
      driverLicenceChecked: true,
    });

  async function draftSale(vehicleId: string) {
    const created = await post('/api/vehicle-sales')
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 12000,
      })
      .expect(201);
    return created.body.id as string;
  }

  const fleetIds = async () =>
    (await get('/api/workshop/loaner-vehicles').expect(200)).body.data.map(
      (row: { id: string }) => row.id,
    );

  const availableIds = async () =>
    (
      await get('/api/workshop/loaner-vehicles/availability')
        .query({ from: inHours(200), to: inHours(210) })
        .expect(200)
    ).body.data.map((row: { vehicle: { id: string } }) => row.vehicle.id);

  it('refuses the invoice while the car is out, naming customer and return date', async () => {
    const { vehicleId, loanerId } = await fleetCar('LOANOUT');
    const bookingId = await reserve(loanerId, 0);
    await handOver(bookingId).expect(201);
    const saleId = await draftSale(vehicleId);

    const res = await post(`/api/vehicle-sales/${saleId}/finalize`).expect(409);

    expect(res.body.code).toBe('VEHICLE_SALE_ON_LOAN');
    expect(res.body.customerName).toBe('Private Seller');
    expect(res.body.returnDate).toMatch(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId },
    });
    expect(sale.status).toBe('DRAFT');
    await expect(
      suite.prisma.invoice.count({ where: { vehicle_sale_id: saleId } }),
    ).resolves.toBe(0);
    await expect(fleetIds()).resolves.toContain(loanerId);
  });

  it('names open reservations, sells, and drops the car from the fleet', async () => {
    const { vehicleId, loanerId } = await fleetCar('LOANSOLD');
    const bookingId = await reserve(loanerId, 48);

    const detail = await get(`/api/vehicle-stock/${vehicleId}`).expect(200);
    expect(detail.body.loaner_bookings).toEqual([
      expect.objectContaining({
        id: bookingId,
        status: 'RESERVED',
        customer: expect.objectContaining({ last_name: 'Seller' }),
      }),
    ]);

    const saleId = await draftSale(vehicleId);
    await post(`/api/vehicle-sales/${saleId}/finalize`).expect(201);

    await expect(fleetIds()).resolves.not.toContain(loanerId);
    await expect(availableIds()).resolves.not.toContain(loanerId);
    const booked = await post('/api/workshop/loaner-bookings')
      .send({
        loanerVehicleId: loanerId,
        customerId: suite.sellerCustomerId,
        plannedFrom: inHours(96),
        plannedTo: inHours(120),
      })
      .expect(400);
    expect(booked.body.code).toBe('LOANER_FLEET_NOT_BOOKABLE');
    const handedOver = await handOver(bookingId).expect(400);
    expect(handedOver.body.code).toBe('LOANER_FLEET_NOT_BOOKABLE');
  });

  it('stops lending a car that was reassigned to a customer', async () => {
    const { vehicleId, loanerId } = await fleetCar('LOANOWNER');
    await http()
      .patch(`/api/vehicles/${vehicleId}`)
      .set('Authorization', auth())
      .send({ customer_id: suite.buyerId })
      .expect(200);

    await expect(fleetIds()).resolves.not.toContain(loanerId);
    await expect(availableIds()).resolves.not.toContain(loanerId);
    const booked = await post('/api/workshop/loaner-bookings')
      .send({
        loanerVehicleId: loanerId,
        customerId: suite.sellerCustomerId,
        plannedFrom: inHours(96),
        plannedTo: inHours(120),
      })
      .expect(400);
    expect(booked.body.code).toBe('LOANER_FLEET_NOT_BOOKABLE');
  });
});
