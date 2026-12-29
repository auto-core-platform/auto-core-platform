import type { Prisma } from '@prisma/client';
import { customerCountry } from '../customer/customer-company-country.js';
import { assertCustomerNamePresent } from '../customer/customer-name.validation.js';
import { withPhoneDigits } from '../customer/customer-phone.util.js';
import {
  assertCustomerVatIdFormat,
  normalizeCustomerVatId,
} from '../customer/customer-vat-id.validation.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';

const trimmed = (value: string | undefined) => (value ?? '').trim();

/** AUT-3925: company name and UID are stored for a company only; a private customer never carries them. */
function identityData(dto: RegisterIntakeDto) {
  const person = {
    first_name: trimmed(dto.firstName),
    last_name: trimmed(dto.lastName),
  };
  if (dto.customerType !== 'COMPANY') {
    return { type: 'PRIVATE' as const, ...person };
  }
  return {
    type: 'COMPANY' as const,
    company_name: trimmed(dto.companyName),
    vat_id: normalizeCustomerVatId(dto.vatId),
    ...person,
  };
}

export async function createIntakeCustomer(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  dto: RegisterIntakeDto,
): Promise<string> {
  const identity = identityData(dto);
  assertCustomerNamePresent(identity);
  const country = await customerCountry(prisma, tenantId, dto.addressCountry);
  if ('vat_id' in identity) {
    assertCustomerVatIdFormat(country, identity.vat_id);
  }
  const customer = await prisma.customer.create({
    data: withPhoneDigits({
      tenant_id: tenantId,
      ...identity,
      email: dto.email,
      phone: dto.phone,
      address_street: trimmed(dto.addressStreet),
      address_zip: trimmed(dto.addressZip),
      address_city: trimmed(dto.addressCity),
      address_country: country,
    }),
  });
  return customer.id;
}
