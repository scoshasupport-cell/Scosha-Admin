import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  FolderArchive,
  Loader2,
  SkipForward,
  Upload,
  XCircle,
} from 'lucide-react';
import { api, ensureAdminSession } from '@/lib/api';
import { cn, getErrorMessage, idOf } from '@/lib/utils';
import type { ApiResponse, Brand, Category } from '@/types';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Label } from '@/components/ui/Label';
import { Select } from '@/components/ui/Select';
import { Badge } from '@/components/ui/Badge';

interface ImportItemResult {
  source: string;
  name: string;
  slug?: string;
  productId?: number | string;
  brand?: string;
  category?: string;
  basePrice?: number;
  status: 'created' | 'updated' | 'skipped' | 'error' | 'would_create' | 'would_update';
  message: string;
  imageCount: number;
  variantCount: number;
}

interface BulkImportResponse {
  summary: {
    layout: string;
    dryRun: boolean;
    total: number;
    created: number;
    updated: number;
    skipped: number;
    failed: number;
  };
  warnings: string[];
  results: ImportItemResult[];
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ProductBulkImportPage() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [defaultBrandId, setDefaultBrandId] = useState('');
  const [defaultCategoryId, setDefaultCategoryId] = useState('');
  const [defaultStatus, setDefaultStatus] = useState<'active' | 'draft' | 'archived'>('active');
  const [duplicateMode, setDuplicateMode] = useState<'skip' | 'update' | 'create_new'>('skip');
  const [autoCreateTaxonomy, setAutoCreateTaxonomy] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeMode, setActiveMode] = useState<'dryRun' | 'import' | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [report, setReport] = useState<BulkImportResponse | null>(null);
  const [resultFilter, setResultFilter] = useState<'all' | 'created' | 'updated' | 'skipped' | 'error'>('all');

  const brandsQ = useQuery({
    queryKey: ['brands', 'all'],
    queryFn: async () => (await api.get<ApiResponse<Brand[]>>('/admin/brands', { params: { limit: 100 } })).data,
  });

  const categoriesQ = useQuery({
    queryKey: ['categories', 'all'],
    queryFn: async () => (await api.get<ApiResponse<Category[]>>('/admin/categories', { params: { limit: 200 } })).data,
  });

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    multiple: false,
    maxSize: 200 * 1024 * 1024,
    accept: {
      'application/zip': ['.zip'],
      'application/x-zip-compressed': ['.zip'],
    },
    onDrop: (accepted, rejected) => {
      if (rejected.length > 0) {
        const msg = rejected[0]?.errors?.[0]?.message || 'Please select a valid .zip file under 200 MB.';
        toast.error(msg);
        return;
      }
      if (accepted[0]) {
        setFile(accepted[0]);
        setReport(null);
        setResultFilter('all');
      }
    },
  });

  const handleDownloadTemplate = async () => {
    try {
      setDownloadingTemplate(true);
      const sessionOk = await ensureAdminSession();
      if (!sessionOk) {
        toast.error('Your admin session expired. Please log in again, then retry.');
        return;
      }
      const res = await api.get('/admin/products/bulk-import/template', {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'scosha-products-import-template.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success('Template ZIP downloaded');
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const runImport = async (dryRun: boolean) => {
    if (!file) {
      toast.error('Please select a .zip file first.');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    if (defaultBrandId) formData.append('defaultBrandId', defaultBrandId);
    if (defaultCategoryId) formData.append('defaultCategoryId', defaultCategoryId);
    formData.append('defaultStatus', defaultStatus);
    formData.append('duplicateMode', duplicateMode);
    formData.append('autoCreateTaxonomy', String(autoCreateTaxonomy));
    formData.append('dryRun', String(dryRun));

    setIsSubmitting(true);
    setActiveMode(dryRun ? 'dryRun' : 'import');
    setUploadProgress(0);

    try {
      const sessionOk = await ensureAdminSession();
      if (!sessionOk) {
        toast.error('Your admin session expired. Please log in again, then retry the ZIP import.');
        return;
      }
      const { data } = await api.post<ApiResponse<BulkImportResponse>>(
        '/admin/products/bulk-import',
        formData,
        {
          timeout: 20 * 60 * 1000, // allow up to 20 min for large imports (e.g. 136 products with images)
          onUploadProgress: (evt) => {
            if (evt.total) {
              setUploadProgress(Math.round((evt.loaded * 100) / evt.total));
            }
          },
        }
      );

      setReport(data.data);
      setResultFilter('all');

      if (dryRun) {
        toast.success(`Preview ready: ${data.data.summary.total} product(s) checked`);
      } else {
        toast.success(
          `Imported ${data.data.summary.created} created, ${data.data.summary.updated} updated`
        );
        qc.invalidateQueries({ queryKey: ['products'] });
        qc.invalidateQueries({ queryKey: ['brands'] });
        qc.invalidateQueries({ queryKey: ['categories'] });
      }
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setIsSubmitting(false);
      setActiveMode(null);
    }
  };

  const filteredResults = useMemo(() => {
    if (!report) return [];
    if (resultFilter === 'all') return report.results;
    if (resultFilter === 'created') {
      return report.results.filter((r) => r.status === 'created' || r.status === 'would_create');
    }
    if (resultFilter === 'updated') {
      return report.results.filter((r) => r.status === 'updated' || r.status === 'would_update');
    }
    return report.results.filter((r) => r.status === resultFilter);
  }, [report, resultFilter]);

  const brands = brandsQ.data?.data || [];
  const categories = categoriesQ.data?.data || [];

  const renderStatusBadge = (status: ImportItemResult['status']) => {
    switch (status) {
      case 'created':
        return <Badge tone="success">Created</Badge>;
      case 'would_create':
        return <Badge tone="info">Will create</Badge>;
      case 'updated':
        return <Badge tone="success">Updated</Badge>;
      case 'would_update':
        return <Badge tone="info">Will update</Badge>;
      case 'skipped':
        return <Badge tone="warning">Skipped</Badge>;
      case 'error':
        return <Badge tone="danger">Error</Badge>;
      default:
        return <Badge>{status}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bulk Import Products (ZIP)"
        description="Upload a single ZIP containing product details and images to add dozens or hundreds of products at once"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={handleDownloadTemplate}
              disabled={downloadingTemplate}
            >
              {downloadingTemplate ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Download Template ZIP
            </Button>
            <Link to="/products">
              <Button variant="ghost">
                <ArrowLeft className="h-4 w-4" /> Back to Products
              </Button>
            </Link>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Upload & Options */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>1. Upload Product ZIP File</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div
                {...getRootProps()}
                className={cn(
                  'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors',
                  isDragActive
                    ? 'border-gray-900 bg-gray-50'
                    : 'border-gray-300 hover:border-gray-400 hover:bg-gray-50/60',
                  isSubmitting && 'pointer-events-none opacity-60'
                )}
              >
                <input {...getInputProps()} />
                {file ? (
                  <>
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                      <FileArchive className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-semibold text-gray-900">{file.name}</p>
                    <p className="mt-1 text-xs text-gray-500">
                      {formatBytes(file.size)} · Click or drag another .zip file to replace
                    </p>
                  </>
                ) : (
                  <>
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-600">
                      <Upload className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-medium text-gray-900">
                      Drag and drop your products .zip file here, or click to browse
                    </p>
                    <p className="mt-1 text-xs text-gray-500">
                      Supports folder-per-product (product.json or details .xlsx + images) or root products.csv / products.xlsx / products.json · Max 200 MB
                    </p>
                  </>
                )}
              </div>

              {isSubmitting && (
                <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2 font-medium text-gray-800">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {activeMode === 'dryRun'
                        ? 'Validating ZIP and previewing products...'
                        : uploadProgress < 100
                          ? 'Uploading ZIP file...'
                          : 'Processing products & uploading images to storage...'}
                    </span>
                    <span className="text-xs font-medium text-gray-600">{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
                    <div
                      className="h-full rounded-full bg-gray-900 transition-all duration-300"
                      style={{ width: `${Math.max(uploadProgress, uploadProgress === 100 ? 100 : 4)}%` }}
                    />
                  </div>
                  {activeMode === 'import' && uploadProgress === 100 && (
                    <p className="text-xs text-gray-500">
                      This can take a minute or two for 100+ products with images. Please keep this tab open.
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2. Import Options</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="defaultBrandId">Default Brand (optional fallback)</Label>
                  <Select
                    id="defaultBrandId"
                    value={defaultBrandId}
                    onChange={(e) => setDefaultBrandId(e.target.value)}
                  >
                    <option value="">Use brand from ZIP file</option>
                    {brands.map((b) => {
                      const bid = idOf(b);
                      return (
                        <option key={bid} value={bid}>
                          {b.name}
                        </option>
                      );
                    })}
                  </Select>
                  <p className="text-xs text-gray-500">
                    Used when a product does not specify a brand.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="defaultCategoryId">Default Category (optional fallback)</Label>
                  <Select
                    id="defaultCategoryId"
                    value={defaultCategoryId}
                    onChange={(e) => setDefaultCategoryId(e.target.value)}
                  >
                    <option value="">Use category from ZIP file</option>
                    {categories.map((c) => {
                      const cid = idOf(c);
                      return (
                        <option key={cid} value={cid}>
                          {c.name}
                        </option>
                      );
                    })}
                  </Select>
                  <p className="text-xs text-gray-500">
                    Used when a product does not specify a category.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="defaultStatus">Default Product Status</Label>
                  <Select
                    id="defaultStatus"
                    value={defaultStatus}
                    onChange={(e) => setDefaultStatus(e.target.value as 'active' | 'draft' | 'archived')}
                  >
                    <option value="active">Active (visible on website)</option>
                    <option value="draft">Draft (hidden until reviewed)</option>
                    <option value="archived">Archived</option>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="duplicateMode">If Product Already Exists (same slug)</Label>
                  <Select
                    id="duplicateMode"
                    value={duplicateMode}
                    onChange={(e) =>
                      setDuplicateMode(e.target.value as 'skip' | 'update' | 'create_new')
                    }
                  >
                    <option value="skip">Skip existing (recommended)</option>
                    <option value="update">Update existing product</option>
                    <option value="create_new">Create duplicate with new slug</option>
                  </Select>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={autoCreateTaxonomy}
                  onChange={(e) => setAutoCreateTaxonomy(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-gray-900 focus:ring-gray-900"
                />
                Automatically create missing brands, categories, and collections found in the ZIP
              </label>

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-gray-100 pt-4">
                <Button
                  variant="outline"
                  onClick={() => runImport(true)}
                  disabled={!file || isSubmitting}
                >
                  {isSubmitting && activeMode === 'dryRun' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FolderArchive className="h-4 w-4" />
                  )}
                  Preview (Dry Run)
                </Button>
                <Button
                  onClick={() => runImport(false)}
                  disabled={!file || isSubmitting}
                >
                  {isSubmitting && activeMode === 'import' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  Import Products
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Format Guide */}
        <Card className="h-fit">
          <CardHeader>
            <CardTitle>Supported ZIP Formats</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs text-gray-600">
            <div>
              <p className="font-semibold text-gray-900">Option A: Folder per product (Recommended)</p>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-gray-900 p-3 text-[11px] leading-relaxed text-gray-100">
{`products.zip
├── product-1/
│   ├── product.json   (or $45.xlsx details sheet)
│   ├── 1.jpg
│   └── 2.png
└── product-2/
    ├── product.json
    └── cover.webp`}
              </pre>
              <p className="mt-1.5">
                All images inside each folder (or its <code>images/</code> subfolder) are uploaded automatically.
                Catalog ZIPs with one folder per product and a <code>$45.xlsx</code>-style details sheet are also supported.
              </p>
            </div>

            <div>
              <p className="font-semibold text-gray-900">Option B: CSV / Excel / JSON list</p>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-gray-900 p-3 text-[11px] leading-relaxed text-gray-100">
{`products.zip
├── products.csv   (or .xlsx / .json)
└── images/
    ├── item-1.jpg
    └── item-2.jpg`}
              </pre>
            </div>

            <div className="space-y-1 border-t border-gray-100 pt-3">
              <p className="font-semibold text-gray-900">Required fields per product</p>
              <ul className="list-disc space-y-0.5 pl-4">
                <li><code>name</code> (product title)</li>
                <li><code>basePrice</code> or <code>price</code></li>
                <li><code>brand</code> &amp; <code>category</code> (or pick defaults above)</li>
              </ul>
              <p className="pt-2 font-semibold text-gray-900">Optional fields</p>
              <p>
                <code>slug</code>, <code>description</code>, <code>details</code>, <code>specs</code>,{' '}
                <code>comparePrice</code>, <code>subCategory</code>, <code>collections</code>,{' '}
                <code>tags</code>, <code>badge</code>, <code>weight</code>, <code>status</code>,{' '}
                <code>featured</code>, <code>trending</code>, <code>newArrival</code>,{' '}
                <code>bestSeller</code>, <code>variants</code> (color, size, sku, stock, price).
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Results Report */}
      {report && (
        <div className="space-y-4">
          {report.warnings.length > 0 && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="space-y-1">
                {report.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <button
              type="button"
              onClick={() => setResultFilter('all')}
              className={cn(
                'rounded-xl border bg-white p-4 text-left transition',
                resultFilter === 'all' ? 'border-gray-900 ring-1 ring-gray-900' : 'border-gray-200 hover:border-gray-300'
              )}
            >
              <p className="text-xs font-medium text-gray-500">Total Found</p>
              <p className="mt-1 text-2xl font-bold text-gray-900">{report.summary.total}</p>
            </button>

            <button
              type="button"
              onClick={() => setResultFilter('created')}
              className={cn(
                'rounded-xl border bg-white p-4 text-left transition',
                resultFilter === 'created' ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-gray-200 hover:border-gray-300'
              )}
            >
              <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {report.summary.dryRun ? 'Will Create' : 'Created'}
              </p>
              <p className="mt-1 text-2xl font-bold text-emerald-700">{report.summary.created}</p>
            </button>

            <button
              type="button"
              onClick={() => setResultFilter('updated')}
              className={cn(
                'rounded-xl border bg-white p-4 text-left transition',
                resultFilter === 'updated' ? 'border-blue-600 ring-1 ring-blue-600' : 'border-gray-200 hover:border-gray-300'
              )}
            >
              <p className="text-xs font-medium text-blue-700">
                {report.summary.dryRun ? 'Will Update' : 'Updated'}
              </p>
              <p className="mt-1 text-2xl font-bold text-blue-700">{report.summary.updated}</p>
            </button>

            <button
              type="button"
              onClick={() => setResultFilter('skipped')}
              className={cn(
                'rounded-xl border bg-white p-4 text-left transition',
                resultFilter === 'skipped' ? 'border-amber-600 ring-1 ring-amber-600' : 'border-gray-200 hover:border-gray-300'
              )}
            >
              <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
                <SkipForward className="h-3.5 w-3.5" />
                Skipped
              </p>
              <p className="mt-1 text-2xl font-bold text-amber-700">{report.summary.skipped}</p>
            </button>

            <button
              type="button"
              onClick={() => setResultFilter('error')}
              className={cn(
                'rounded-xl border bg-white p-4 text-left transition',
                resultFilter === 'error' ? 'border-red-600 ring-1 ring-red-600' : 'border-gray-200 hover:border-gray-300'
              )}
            >
              <p className="flex items-center gap-1.5 text-xs font-medium text-red-700">
                <XCircle className="h-3.5 w-3.5" />
                Failed
              </p>
              <p className="mt-1 text-2xl font-bold text-red-700">{report.summary.failed}</p>
            </button>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>
                {report.summary.dryRun ? 'Preview Report (No changes saved yet)' : 'Import Results'}
                <span className="ml-2 text-xs font-normal text-gray-500">
                  Layout detected: {report.summary.layout}
                </span>
              </CardTitle>
              {report.summary.dryRun && report.summary.failed === 0 && (
                <Button size="sm" onClick={() => runImport(false)} disabled={isSubmitting}>
                  Looks good — Import Now
                </Button>
              )}
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-y border-gray-100 bg-gray-50 text-xs font-medium uppercase text-gray-500">
                  <tr>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Source</th>
                    <th className="px-4 py-3">Images</th>
                    <th className="px-4 py-3">Variants</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredResults.map((row, idx) => (
                    <tr key={`${row.source}-${idx}`} className="hover:bg-gray-50/70">
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">{row.name}</p>
                        {row.slug && <p className="text-xs text-gray-500">{row.slug}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500">{row.source}</td>
                      <td className="px-4 py-3 text-gray-700">{row.imageCount}</td>
                      <td className="px-4 py-3 text-gray-700">{row.variantCount}</td>
                      <td className="px-4 py-3">{renderStatusBadge(row.status)}</td>
                      <td className="max-w-xs px-4 py-3 text-xs text-gray-600">{row.message}</td>
                      <td className="px-4 py-3 text-right">
                        {row.productId && !report.summary.dryRun && (
                          <Link
                            to={`/products/${row.productId}`}
                            className="inline-flex items-center gap-1 text-xs font-medium text-gray-700 hover:text-gray-900 hover:underline"
                          >
                            Edit <ExternalLink className="h-3 w-3" />
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredResults.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-500">
                        No items match this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
