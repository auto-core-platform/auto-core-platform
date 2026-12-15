import { plainToInstance } from 'class-transformer';
import { RegisterIntakeDto } from '../../workshop/dto/register-intake.dto.js';
import { CreateCustomerDto } from './create-customer.dto.js';
import { UpdateCustomerDto } from './update-customer.dto.js';

describe('customer email is stored lower-case (AUT-2370)', () => {
  it('lower-cases and trims the email on create', () => {
    const dto = plainToInstance(CreateCustomerDto, {
      first_name: 'Petra',
      last_name: 'Pendler',
      email: ' MAX@Example.at ',
    });
    expect(dto.email).toBe('max@example.at');
  });

  it('lower-cases the email on update', () => {
    const dto = plainToInstance(UpdateCustomerDto, { email: 'MAX@Example.AT' });
    expect(dto.email).toBe('max@example.at');
  });

  it('keeps a blank email as no address', () => {
    const dto = plainToInstance(CreateCustomerDto, { email: '  ' });
    expect(dto.email).toBeNull();
  });

  it('lower-cases the email of the workshop quick registration', () => {
    const dto = plainToInstance(RegisterIntakeDto, { email: 'MAX@Example.AT' });
    expect(dto.email).toBe('max@example.at');
  });
});
