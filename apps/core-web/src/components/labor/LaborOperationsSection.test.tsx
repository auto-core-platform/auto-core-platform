import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import deSettings from '../../../../../locales/de/settings.json';
import { accessForRole } from '@/access/test-access';
import type { FixtureRole } from '@/access/role-permissions';
import { LaborOperationsSection } from './LaborOperationsSection';

const mocks = vi.hoisted(() => ({
  role: 'OWNER' as string,
  operations: [] as Array<Record<string, unknown>>,
  isError: false,
  save: vi.fn(),
  bulk: vi.fn(),
  reset: vi.fn(),
  bulkData: undefined as undefined | Record<string, unknown>,
  filters: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mocks.role as FixtureRole),
}));
vi.mock('@/api/labor', () => ({
  LABOR_OPERATIONS_PAGE_SIZE: 25,
  flattenLaborCategories: () => [{ id: 'c1', name: 'Bremsen' }],
  useLaborCategories: () => ({ data: undefined }),
  useLaborOperations: (filter: Record<string, unknown>) => {
    mocks.filters.push(filter);
    return {
      data: {
        data: mocks.operations,
        meta: { total: mocks.operations.length },
      },
      isLoading: false,
      isError: mocks.isError,
      refetch: vi.fn(),
    };
  },
  useSaveLaborOperation: () => ({ mutateAsync: mocks.save, isPending: false }),
  useBulkLaborRate: () => ({
    mutate: mocks.bulk,
    mutateAsync: mocks.save,
    reset: mocks.reset,
    data: mocks.bulkData,
    isPending: false,
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const t = deSettings.labor.workValues;

const op = {
  id: 'o1',
  code: 'BRK-003',
  description: 'Bremsbeläge',
  standardAw: 1.5,
  hourlyRate: 95,
  categoryId: null,
  isActive: true,
};

describe('LaborOperationsSection', () => {
  beforeEach(() => {
    mocks.role = 'OWNER';
    mocks.operations = [
      op,
      { ...op, id: 'o2', code: 'BRK-004', isActive: false },
    ];
    mocks.isError = false;
    mocks.save.mockReset();
    mocks.bulk.mockReset();
    mocks.bulkData = undefined;
    mocks.filters = [];
  });

  it('lists operations with AW and rate and marks inactive ones', () => {
    render(<LaborOperationsSection />);
    const rows = screen.getAllByTestId('labor-operation-row');
    expect(rows[0]).toHaveTextContent('BRK-003 · Bremsbeläge');
    expect(rows[0]).toHaveTextContent('1,5 AW');
    expect(rows[0]).toHaveTextContent('95,00');
    expect(rows[1]).toHaveTextContent(t.inactive);
  });

  it('AUT-3453: WHEN SALES opens the work values THEN they are listed without add, bulk and edit buttons', () => {
    mocks.role = 'SALES';
    render(<LaborOperationsSection />);
    expect(screen.getAllByTestId('labor-operation-row')[0]).toHaveTextContent('BRK-003');
    expect(screen.queryByRole('button', { name: t.bulk.open })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(t.add) })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.editAria.replace('{{code}}', 'BRK-003') })).not.toBeInTheDocument();
  });

  it('renders nothing for roles without labor.read', () => {
    mocks.role = 'TECH';
    const { container } = render(<LaborOperationsSection />);
    expect(container).toBeEmptyDOMElement();
  });

  it('passes the search term to the query', () => {
    render(<LaborOperationsSection />);
    fireEvent.change(screen.getByLabelText(t.searchAria), {
      target: { value: 'BRK' },
    });
    expect(mocks.filters.at(-1)).toMatchObject({ search: 'BRK', page: 1 });
  });

  it('validates before saving and saves a new rate on edit', async () => {
    render(<LaborOperationsSection />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t.add) }));
    fireEvent.click(await screen.findByRole('button', { name: t.save }));
    expect(await screen.findByText(t.errors.code)).toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t.cancel }));

    mocks.save.mockResolvedValue({});
    fireEvent.click(
      screen.getAllByRole('button', {
        name: t.editAria.replace('{{code}}', 'BRK-003'),
      })[0],
    );
    fireEvent.change(await screen.findByLabelText(t.rate), {
      target: { value: '105' },
    });
    fireEvent.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        id: 'o1',
        data: expect.objectContaining({
          code: 'BRK-003',
          hourlyRate: 105,
          standardAw: 1.5,
        }),
      }),
    );
  });

  it('AUT-4413: WHEN a member with the cost right saves a work value THEN the internal cost rate is sent', async () => {
    mocks.operations = [{ ...op, internalCost: 40 }];
    render(<LaborOperationsSection />);
    fireEvent.click(screen.getByRole('button', { name: t.editAria.replace('{{code}}', 'BRK-003') }));
    const field = screen.getByLabelText(t.internalCost);
    expect(field).toHaveValue('40');
    fireEvent.change(field, { target: { value: '45,5' } });
    fireEvent.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({ id: 'o1', data: expect.objectContaining({ internalCost: 45.5 }) }),
    );
  });

  it('AUT-4352: WHEN operations have a fixed price THEN the list says fixed price or free of charge', () => {
    mocks.operations = [
      { ...op, fixedPriceNet: 49 },
      { ...op, id: 'o2', code: 'BRK-004', fixedPriceNet: 0 },
    ];
    render(<LaborOperationsSection />);
    const rows = screen.getAllByTestId('labor-operation-row');
    expect(rows[0]).toHaveTextContent('Festpreis € 49,00');
    expect(rows[1]).toHaveTextContent(t.freeOfCharge);
  });

  it('AUT-4352: WHEN a fixed price is entered THEN the price group switch appears and both are saved', async () => {
    mocks.save.mockResolvedValue({});
    render(<LaborOperationsSection />);
    fireEvent.click(screen.getAllByRole('button', { name: t.editAria.replace('{{code}}', 'BRK-003') })[0]);
    expect(screen.queryByLabelText(t.fixedFollowsGroup)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(t.fixedPrice), { target: { value: '49' } });
    fireEvent.click(screen.getByLabelText(t.fixedFollowsGroup));
    fireEvent.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        id: 'o1',
        data: expect.objectContaining({ fixedPriceNet: 49, fixedPriceFollowsPriceGroup: true }),
      }),
    );
  });

  it('AUT-4352: WHEN the hourly rate is changed for all THEN the preview says how many fixed prices are skipped', () => {
    mocks.bulkData = { applied: false, count: 5, changedCount: 3, skippedFixedPriceCount: 2 };
    render(<LaborOperationsSection />);
    fireEvent.click(screen.getByRole('button', { name: t.bulk.open }));
    fireEvent.change(screen.getByLabelText(t.bulk.rate), { target: { value: '110' } });
    expect(screen.getByTestId('labor-bulk-preview')).toHaveTextContent('2 Festpreise übersprungen');
  });
});
