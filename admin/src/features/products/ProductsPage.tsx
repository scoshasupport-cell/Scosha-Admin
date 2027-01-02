import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { Plus, Pencil, Trash2, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '@/lib/api';
import { formatCurrency, formatDateTime, getErrorMessage, idOf } from '@/lib/utils';
import type { ApiResponse, Product } from '@/types';
import { PageHeader } from '@/components/PageHeader';
import { DataTable } from '@/components/DataTable';
import { StatusBadge } from '@/components/StatusBadge';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Select } from '@/components/ui/Select';
import { Card } from '@/components/ui/Card';
import { useDebounce } from '@/hooks/useDebounce';

const DELETE_ALL_CONFIRM = 'DELETE ALL';

export function ProductsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [deleteAllCount, setDeleteAllCount] = useState<number | null>(null);
  const [deleteAllConfirm, setDeleteAllConfirm] = useState('');
  const [deleteAllCountLoading, setDeleteAllCountLoading] = useState(false);
  const [deleteAllError, setDeleteAllError] = useState('');
  const debounced = useDebounce(q);

  const parentCategories = [
    { slug: 'clothes', name: 'Clothes' },
    { slug: 'furniture', name: 'Furniture' },
    { slug: 'skincare', name: 'Skincare' },
    { slug: 'electronics', name: 'Electronics' },
  ];

  const { data, isLoading } = useQuery({
    queryKey: ['products', page, debounced, status, category],
    queryFn: async () =>
      (
        await api.get<ApiResponse<Product[]>>('/admin/products', {
          params: {
            page,
            limit: 20,
            search: debounced || undefined,
            status: status || undefined,
            category: category || undefined,
          },
        })
      ).data,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => api.delete(`/admin/products/${id}`),
    onSuccess: () => {
      toast.success('Product archived (hidden from shop)');
      setDeleteId(null);
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const removeAll = useMutation({
    mutationFn: async () =>
      (
        await api.post<ApiResponse<{ deleted: number }>>('/admin/products/delete-all', {
          confirm: DELETE_ALL_CONFIRM,
        })
      ).data,
    onSuccess: (res) => {
      const deleted = res.data?.deleted ?? 0;
      toast.success(
        deleted === 1
          ? 'Deleted 1 product (archived and hidden from shop)'
          : `Deleted ${deleted} products (archived and hidden from shop)`
      );
      setDeleteAllOpen(false);
      setDeleteAllConfirm('');
      setDeleteAllError('');
      setDeleteAllCount(null);
      setPage(1);
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (e) => {
      const message = getErrorMessage(e);
      setDeleteAllError(message);
      toast.error(message);
    },
  });

  const columns = useMemo<ColumnDef<Product>[]>(
    () => [
      {
        header: 'Product',
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            {row.original.images?.[0] ? (
              <img src={row.original.images[0]} alt="" className="h-10 w-10 rounded object-cover" />
            ) : (
              <div className="h-10 w-10 rounded bg-gray-100" />
            )}
            <div>
              <p className="font-medium text-gray-900">{row.original.name}</p>
              <p className="text-xs text-gray-500">{row.original.slug}</p>
            </div>
          </div>
        ),
      },
      {
        header: 'Price',
        cell: ({ row }) => formatCurrency(row.original.basePrice),
      },
      {
        header: 'Status',
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        header: 'Updated',
        cell: ({ row }) => formatDateTime(row.original.updatedAt || row.original.createdAt),
      },
      {
        header: '',
        id: 'actions',
        cell: ({ row }) => {
          const pid = idOf(row.original);
          return (
            <div className="flex justify-end gap-1">
              <Button variant="ghost" size="sm" disabled={!pid} onClick={() => navigate(`/products/${pid}`)}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="sm" disabled={!pid} onClick={() => setDeleteId(pid)}>
                <Trash2 className="h-4 w-4 text-red-500" />
              </Button>
            </div>
          );
        },
      },
    ],
    [navigate]
  );

  const meta = data?.meta;
  const totalPages = meta?.totalPages || meta?.pages || 1;

  async function openDeleteAll() {
    setDeleteAllOpen(true);
    setDeleteAllConfirm('');
    setDeleteAllError('');
    setDeleteAllCount(null);
    setDeleteAllCountLoading(true);
    try {
      const [active, draft] = await Promise.all([
        api.get<ApiResponse<Product[]>>('/admin/products', { params: { page: 1, limit: 1, status: 'active' } }),
        api.get<ApiResponse<Product[]>>('/admin/products', { params: { page: 1, limit: 1, status: 'draft' } }),
      ]);
      const count = (active.data.meta?.total || 0) + (draft.data.meta?.total || 0);
      setDeleteAllCount(count);
    } catch (e) {
      const message = getErrorMessage(e, 'Could not load the product count');
      setDeleteAllError(message);
      toast.error(message);
    } finally {
      setDeleteAllCountLoading(false);
    }
  }

  function closeDeleteAll() {
    if (removeAll.isPending) return;
    setDeleteAllOpen(false);
    setDeleteAllConfirm('');
    setDeleteAllError('');
    setDeleteAllCount(null);
  }

  const confirmReady = deleteAllConfirm === DELETE_ALL_CONFIRM && deleteAllCount !== null && !deleteAllCountLoading;

  return (
    <div>
      <PageHeader
        title="Products"
        description="Manage catalog products and variants"
        actions={
          <div className="flex flex-col items-stretch gap-2 sm:items-end">
            <div className="flex items-center gap-2">
              <Link to="/products/import">
                <Button variant="outline">
                  <Upload className="h-4 w-4" /> Bulk import (ZIP)
                </Button>
              </Link>
              <Link to="/products/new">
                <Button>
                  <Plus className="h-4 w-4" /> Add product
                </Button>
              </Link>
            </div>
            <Button variant="danger" onClick={() => void openDeleteAll()}>
              <Trash2 className="h-4 w-4" /> Delete all products
            </Button>
          </div>
        }
      />
      <Card>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row">
          <Input placeholder="Search products..." value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <Select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className="sm:w-44">
            <option value="">All categories</option>
            {parentCategories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="sm:w-44">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </Select>
        </div>
        <DataTable
          columns={columns}
          data={data?.data || []}
          loading={isLoading}
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
          emptyTitle="No products"
          emptyActionLabel="Add product"
          onEmptyAction={() => navigate('/products/new')}
        />
      </Card>
      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Archive product?"
        description="The product will be archived and hidden from the website. You can still find it by filtering status to Archived."
        confirmLabel="Archive"
        danger
        loading={remove.isPending}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => deleteId && remove.mutate(deleteId)}
      />
      {deleteAllOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={closeDeleteAll} />
          <div className="relative w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-gray-900">Delete all products?</h2>
            <p className="mt-2 text-sm text-gray-500">
              {deleteAllCountLoading || deleteAllCount === null
                ? 'Loading the current product count…'
                : `This permanently removes all ${deleteAllCount} product${deleteAllCount === 1 ? '' : 's'} from the shop by archiving them, the same way deleting a single product works. Variants and images stay with the archived products, and past orders keep their item names, prices, and history.`}
            </p>
            <div className="mt-4">
              <Label htmlFor="delete-all-confirm">Type DELETE ALL to confirm</Label>
              <Input
                id="delete-all-confirm"
                value={deleteAllConfirm}
                onChange={(e) => setDeleteAllConfirm(e.target.value)}
                autoComplete="off"
                disabled={removeAll.isPending}
                placeholder="DELETE ALL"
              />
            </div>
            {deleteAllError && <p className="mt-3 text-sm text-red-600">{deleteAllError}</p>}
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="outline" onClick={closeDeleteAll} disabled={removeAll.isPending}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={removeAll.isPending}
                disabled={!confirmReady}
                onClick={() => removeAll.mutate()}
              >
                Delete all products
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
