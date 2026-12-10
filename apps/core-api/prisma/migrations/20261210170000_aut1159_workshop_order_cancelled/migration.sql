-- AUT-1159: an order can be cancelled before work starts. Expand-only: one new enum value.
ALTER TYPE "WorkshopOrderStatus" ADD VALUE 'CANCELLED';
