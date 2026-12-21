-- AUT-2946: a vehicle sale undone by a full credit note and taken back into stock.
ALTER TYPE "VehicleSaleStatus" ADD VALUE 'REVERSED';
