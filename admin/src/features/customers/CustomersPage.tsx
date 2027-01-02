import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { Archive, Eye, RotateCcw, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '@/lib/api';
import { formatCurrency, formatDate, getErrorMessage } from '@/lib/utils';
import type { ApiResponse, Customer } from '@/types';
import { PageHeader } from '@/components/PageHeader';
import { DataTable } from '@/components/DataTable';
import { StatusBadge } from '@/components/StatusBadge';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PermanentDeleteDialog } from '@/components/PermanentDeleteDialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { useDebounce } from '@/hooks/useDebounce';

function customerId(c: Customer) {
  return String(c._id || (c as Customer & { id?: string | number }).id || '');
}

type CustomerTab = 'active' | 'archived';

export function CustomersPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<CustomerTab>('active');
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const debounced = useDebounce(q);

  const { data, isLoading } = useQuery({
    queryKey: ['customers', page, debounced, tab],
    queryFn: async () =>
      (
        await api.get<ApiResponse<Customer[]>>('/admin/customers', {
          params: { page, limit: 20, q: debounced || undefined, status: tab },
        })
      ).data,
  });

  const archive = useMutation({
    mutationFn: async (id: string) => api.post(`/admin/customers/${id}/archive`),
    onSuccess: () => {
      toast.success('Customer archived');
      setArchiveId(null);
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const permanentDelete = useMutation({
    mutationFn: async ({ id, confirm }: { id: string; confirm: string }) =>
      api.post(`/admin/customers/${id}/permanent-delete`, { confirm }),
    onSuccess: () => {
      toast.success('Customer permanently deleted');
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const restore = useMutation({
    mutationFn: async (id: string) => api.post(`/admin/customers/${id}/restore`),
    onSuccess: () => {
      toast.success('Customer restored');
      setRestoreId(null);
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns = useMemo<ColumnDef<Customer>[]>(
    () => [
      {
        header: 'Customer',
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.name || '—'}</p>
            <p className="text-xs text-gray-500">{row.original.email}</p>
          </div>
        ),
      },
      { header: 'Phone', cell: ({ row }) => row.original.phone || '—' },
      {
        header: 'VIP',
        cell: ({ row }) => (row.original.isVip ? 'Yes' : '—'),
      },
      {
        header: 'Orders',
        cell: ({ row }) => row.original.ordersCount ?? '—',
      },
      {
        header: 'Spent',
        cell: ({ row }) => formatCurrency(row.original.totalSpent),
      },
      { header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.status || 'active'} /> },
      { header: 'Joined', cell: ({ row }) => formatDate(row.original.createdAt) },
      {
        header: '',
        id: 'actions',
        cell: ({ row }) => {
          const id = customerId(row.original);
          const archived = (row.original.status || 'active') === 'archived';
          return (
            <div className="flex justify-end gap-1">
              <Button variant="ghost" size="sm" onClick={() => navigate(`/customers/${id}`)}>
                <Eye className="h-4 w-4" />
              </Button>
              {archived ? (
                <Button variant="ghost" size="sm" onClick={() => setRestoreId(id)} aria-label="Restore customer">
                  <RotateCcw className="h-4 w-4 text-brand" />
                </Button>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => setArchiveId(id)} aria-label="Archive customer">
                  <Archive className="h-4 w-4 text-amber-600" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeleteTarget(row.original)}
                aria-label="Delete permanently"
              >
                <Trash2 className="h-4 w-4 text-red-500" />
              </Button>
            </div>
          );
        },
      },
    ],
    [navigate]
  );

  return (
    <div>
      <PageHeader title="Customers" description="Registered store customers" />
      <Card>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center">
          <div className="flex rounded-lg border border-gray-200 p-1">
            <button
              type="button"
              className={`rounded-md px-3 py-1.5 text-sm ${tab === 'active' ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              onClick={() => {
                setTab('active');
                setPage(1);
              }}
            >
              Active
            </button>
            <button
              type="button"
              className={`rounded-md px-3 py-1.5 text-sm ${tab === 'archived' ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              onClick={() => {
                setTab('archived');
                setPage(1);
              }}
            >
              Archived
            </button>
          </div>
          <Input
            placeholder="Search customers..."
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <DataTable
          columns={columns}
          data={data?.data || []}
          loading={isLoading}
          page={page}
          totalPages={data?.meta?.totalPages || data?.meta?.pages || 1}
          onPageChange={setPage}
          emptyTitle={tab === 'archived' ? 'No archived customers' : 'No customers'}
        />
      </Card>
      <ConfirmDialog
        open={Boolean(archiveId)}
        title="Archive customer?"
        description="This deactivates the account and signs the customer out. Their orders, addresses, and reviews stay in admin so history is kept. You can restore the customer later."
        confirmLabel="Archive customer"
        danger
        loading={archive.isPending}
        onCancel={() => setArchiveId(null)}
        onConfirm={() => archiveId && archive.mutate(archiveId)}
      />
      <ConfirmDialog
        open={Boolean(restoreId)}
        title="Restore customer?"
        description="This reactivates the account so the customer can sign in again with their existing email and password."
        confirmLabel="Restore customer"
        loading={restore.isPending}
        onCancel={() => setRestoreId(null)}
        onConfirm={() => restoreId && restore.mutate(restoreId)}
      />
      <PermanentDeleteDialog
        open={Boolean(deleteTarget)}
        customerLabel={deleteTarget?.name || deleteTarget?.email || 'this customer'}
        confirmHint={deleteTarget?.email || deleteTarget?.phone || 'DELETE'}
        loading={permanentDelete.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={(confirm) =>
          deleteTarget && permanentDelete.mutate({ id: customerId(deleteTarget), confirm })
        }
      />
    </div>
  );
}
