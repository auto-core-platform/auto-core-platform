import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import deSettings from '../../../../../locales/de/settings.json';
import { accessForRole } from '@/access/test-access';
import type { FixtureRole } from '@/access/role-permissions';
import { LaborOperationsSection } from './LaborOperationsSection';
import { todayIso } from './price-group-form';
import { formatDate } from '@/lib/format';
import { toast } from 'sonner';

const mocks = vi.hoisted(() => ({
  role: 'OWNER' as string,
  withoutPermission: '' as string,
  operations: [] as Array<Record<string, unknown>>,
  isError: false,
  save: vi.fn(),
  bulk: vi.fn(),
  reset: vi.fn(),
  bulkData: undefined as undefined | Record<string, unknown>,
  bulkError: null as Error | null,
  applyBulk: vi.fn(),
  filters: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/access/use-access', () => ({
  useAccess: () => {
    const access = accessForRole(mocks.role as FixtureRole);
    if (!mocks.withoutPermission) return access;
    const permissions = [...access.permissions].filter((id) => id !== mocks.withoutPermission);
    return { ...access, permissions: new Set(permissions) };
  },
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
    mutateAsync: mocks.applyBulk,
    reset: mocks.reset,
    data: mocks.bulkData,
    error: mocks.bulkError,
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
    mocks.withoutPermission = '';
    mocks.operations = [
      op,
      { ...op, id: 'o2', code: 'BRK-004', isActive: false },
    ];
    mocks.isError = false;
    mocks.save.mockReset();
    mocks.bulk.mockReset();
    mocks.bulkData = undefined;
    mocks.bulkError = null;
    mocks.applyBulk.mockReset();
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

  const preview = {
    applied: false,
    count: 5,
    changedCount: 2,
    skippedFixedPriceCount: 2,
    categoryCount: 1,
    plannedCount: 0,
    validFrom: '2000-01-01',
    standardRate: 95,
    groups: [
      { oldRate: 95, newRate: 105, operationCount: 2, categoryCount: 1, selected: true },
      { oldRate: 140, newRate: 105, operationCount: 1, categoryCount: 0, selected: false },
    ],
  };
  const openBulk = (value: string) => {
    fireEvent.click(screen.getByRole('button', { name: t.bulk.open }));
    fireEvent.change(screen.getByLabelText(t.bulk.rate), { target: { value } });
  };
  const lastRequest = () => mocks.bulk.mock.calls.at(-1)?.[0];

  it('AUT-3443: WHEN the preview loads THEN old and new rates show with counts and special rates stay', () => {
    mocks.bulkData = preview;
    render(<LaborOperationsSection />);
    openBulk('105');
    const list = screen.getByTestId('labor-bulk-preview');
    expect(list).toHaveTextContent('5 Positionen, 2 ändern sich');
    expect(list).toHaveTextContent('€ 95,00 → € 105,00');
    expect(list).toHaveTextContent('2 Arbeitswerte · 1 Kategorie');
    expect(list).toHaveTextContent('€ 140,00 bleibt');
    expect(list).toHaveTextContent('2 Festpreise übersprungen');
    expect(screen.getByText(t.bulk.priceGroups)).toBeInTheDocument();
    expect(lastRequest()).toMatchObject({ mode: 'SET', hourlyRate: 105, includeCategories: true, includeRates: undefined, dryRun: true });
  });

  it('AUT-3443: WHEN a special rate is ticked and categories unticked THEN the request takes both over', async () => {
    mocks.bulkData = preview;
    mocks.applyBulk.mockResolvedValue({ validFrom: '2000-01-01' });
    render(<LaborOperationsSection />);
    openBulk('105');
    fireEvent.click(screen.getByRole('checkbox', { name: /140,00/ }));
    fireEvent.click(screen.getByLabelText(t.bulk.withCategories));
    expect(lastRequest()).toMatchObject({ includeRates: [95, 140], includeCategories: false });
    fireEvent.click(screen.getByRole('button', { name: t.bulk.apply }));
    await waitFor(() => expect(mocks.applyBulk).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false, includeRates: [95, 140] })));
    expect(toast.success).toHaveBeenCalledWith(t.bulk.applied);
  });

  it('AUT-3443: WHEN a later start and a percent change are entered THEN the change is planned', async () => {
    mocks.bulkData = preview;
    const later = `${new Date().getFullYear() + 1}-01-01`;
    mocks.applyBulk.mockResolvedValue({ validFrom: later });
    render(<LaborOperationsSection />);
    fireEvent.click(screen.getByRole('button', { name: t.bulk.open }));
    expect(screen.getByLabelText(t.bulk.validFrom)).toHaveValue(formatDate(todayIso()));
    fireEvent.change(screen.getByLabelText(t.bulk.mode), { target: { value: 'PERCENT' } });
    fireEvent.change(screen.getByLabelText(t.bulk.percent), { target: { value: '-2,5' } });
    fireEvent.change(screen.getByLabelText(t.bulk.validFrom), { target: { value: formatDate(later) } });
    expect(lastRequest()).toMatchObject({ mode: 'PERCENT', percent: -2.5, validFrom: later });
    fireEvent.click(screen.getByRole('button', { name: t.bulk.apply }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t.bulk.scheduled.replace('{{date}}', formatDate(later))));
  });

  it('AUT-3443: WHEN value or date are unusable or nothing changes THEN apply is disabled with the reason', () => {
    render(<LaborOperationsSection />);
    fireEvent.click(screen.getByRole('button', { name: t.bulk.open }));
    const apply = screen.getByRole('button', { name: t.bulk.apply });
    expect(apply).toBeDisabled();
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(t.bulk.needValue);
    fireEvent.change(screen.getByLabelText(t.bulk.rate), { target: { value: '105' } });
    fireEvent.change(screen.getByLabelText(t.bulk.validFrom), { target: { value: '01.01.2000' } });
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(t.bulk.needDate);
    expect(apply).toBeDisabled();
  });

  it('AUT-3443: WHEN no work value matches THEN the preview is empty and apply stays disabled', () => {
    mocks.bulkData = { ...preview, count: 0, changedCount: 0, categoryCount: 0, skippedFixedPriceCount: 0, groups: [] };
    render(<LaborOperationsSection />);
    openBulk('105');
    expect(screen.getByTestId('labor-bulk-preview')).toHaveTextContent('0 Positionen');
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(t.bulk.needChange);
  });

  it('AUT-3443: WHEN the preview fails THEN the error is shown', () => {
    mocks.bulkError = new Error('boom');
    render(<LaborOperationsSection />);
    openBulk('105');
    expect(screen.getByRole('alert')).toHaveTextContent(t.toast.bulkFailed);
    expect(screen.getByRole('button', { name: t.bulk.apply })).toBeDisabled();
  });

  it('AUT-3443: WHEN a category is filtered THEN the dialog names it and sends it', () => {
    render(<LaborOperationsSection />);
    fireEvent.change(screen.getByLabelText(t.category), { target: { value: 'c1' } });
    openBulk('105');
    expect(screen.getByText(t.bulk.onlyCategory.replace('{{name}}', 'Bremsen'))).toBeInTheDocument();
    expect(lastRequest()).toMatchObject({ categoryId: 'c1' });
  });

  it('AUT-3443: WHEN the member may not change categories THEN the checkbox is hidden and none are sent', () => {
    mocks.withoutPermission = 'labor.category.manage';
    render(<LaborOperationsSection />);
    openBulk('105');
    expect(screen.queryByLabelText(t.bulk.withCategories)).not.toBeInTheDocument();
    expect(lastRequest()).toMatchObject({ includeCategories: false });
  });

  it('AUT-3443: WHEN the current rate is planned again THEN the earlier plan can be withdrawn', async () => {
    const later = `${new Date().getFullYear() + 1}-01-01`;
    mocks.bulkData = { ...preview, changedCount: 0, categoryCount: 0, plannedCount: 2 };
    mocks.applyBulk.mockResolvedValue({ validFrom: later, changedCount: 0, categoryCount: 0 });
    render(<LaborOperationsSection />);
    openBulk('95');
    expect(screen.getByTestId('labor-bulk-preview')).toHaveTextContent('2 Planungen für dieses Datum werden ersetzt');
    fireEvent.click(screen.getByRole('button', { name: t.bulk.apply }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t.bulk.withdrawn.replace('{{date}}', formatDate(later))));
  });
});
