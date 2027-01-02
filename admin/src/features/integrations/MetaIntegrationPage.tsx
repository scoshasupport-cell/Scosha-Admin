import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  XCircle,
  Info,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatDateTime, getErrorMessage } from "@/lib/utils";
import type { ApiResponse } from "@/types";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";

type MetaStatus = {
  integration: {
    feedEnabled: boolean;
    feedTokenConfigured: boolean;
    storeUrl: string | null;
    currency: string | null;
    catalogConnectionStatus: "not_configured" | "feed_only" | "credentials_configured";
    directApiConfigured: boolean;
    catalogAutoSyncEnabled?: boolean;
    catalogAutoSyncReady?: boolean;
    catalogAutoSyncNote?: string;
    metaCatalogVerified: boolean;
    note: string;
    accessTokenConfigured: boolean;
    catalogIdConfigured: boolean;
  };
  feed: {
    enabled: boolean;
    url: string;
    format: string;
    lastGeneratedAt: string | null;
    lastItemCount: number | null;
    lastEligibleProducts: number | null;
    lastError: string | null;
  };
  products: {
    eligiblePublished: number;
    syncCounts: {
      pending: number;
      synced: number;
      failed: number;
      excluded: number;
      unset: number;
    };
  };
  directApi: {
    available: boolean;
    graphApiVersion: string | null;
  };
  organicAutoPost?: {
    enabled: boolean;
    configured: boolean;
    igUserIdConfigured: boolean;
    pageIdConfigured: boolean;
    tokenConfigured: boolean;
    note: string;
    dailyLimit?: number;
    postedToday?: number;
    remainingToday?: number;
    pendingTotal?: number;
    batchRunning?: boolean;
  };
};

type SyncLog = {
  id: number;
  productId: number | null;
  action: string;
  status: string;
  message: string | null;
  createdAt: string;
};

type FailedProduct = {
  id: number;
  name: string;
  slug: string;
  status: string;
  syncStatus: string;
  lastSyncError: string | null;
};

function StatusBadge({ status }: { status: MetaStatus["integration"]["catalogConnectionStatus"] }) {
  if (status === "credentials_configured") {
    return <Badge tone="success">API credentials set</Badge>;
  }
  if (status === "feed_only") {
    return <Badge tone="info">Feed ready (scheduled fetch)</Badge>;
  }
  return <Badge tone="warning">Not configured</Badge>;
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Never";
  const formatted = formatDateTime(value);
  return formatted === "—" ? value : formatted;
}

export function MetaIntegrationPage() {
  const qc = useQueryClient();
  const [showFailed, setShowFailed] = useState(false);

  const statusQ = useQuery({
    queryKey: ["meta-integration-status"],
    queryFn: async () =>
      (await api.get<ApiResponse<MetaStatus>>("/admin/meta/status")).data,
  });

  const logsQ = useQuery({
    queryKey: ["meta-integration-logs"],
    queryFn: async () =>
      (await api.get<ApiResponse<SyncLog[]>>("/admin/meta/logs?limit=20")).data,
  });

  const failedQ = useQuery({
    queryKey: ["meta-integration-failed"],
    enabled: showFailed,
    queryFn: async () =>
      (await api.get<ApiResponse<FailedProduct[]>>("/admin/meta/failed-products?limit=50"))
        .data,
  });

  const refresh = useMutation({
    mutationFn: async () => api.post("/admin/meta/feed/refresh"),
    onSuccess: async () => {
      toast.success("Feed regenerated from database");
      await qc.invalidateQueries({ queryKey: ["meta-integration-status"] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const syncAll = useMutation({
    mutationFn: async () => api.post("/admin/meta/sync"),
    onSuccess: async (res) => {
      const data = (res.data as ApiResponse<{ synced?: number; failed?: number }>)?.data;
      toast.success(
        `API sync finished: ${data?.synced ?? 0} ok, ${data?.failed ?? 0} failed`,
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["meta-integration-status"] }),
        qc.invalidateQueries({ queryKey: ["meta-integration-logs"] }),
      ]);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const organicBatch = useMutation({
    mutationFn: async () => api.post("/admin/meta/organic-batch", { backfill: true }),
    onSuccess: async (res) => {
      const data = (
        res.data as ApiResponse<{ posted?: number; failed?: number; remainingAfter?: number }>
      )?.data;
      toast.success(
        `Organic batch: ${data?.posted ?? 0} posted, ${data?.failed ?? 0} failed, ${data?.remainingAfter ?? 0} left today`,
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["meta-integration-status"] }),
        qc.invalidateQueries({ queryKey: ["meta-integration-logs"] }),
      ]);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const data = statusQ.data?.data;
  const feedUrl = data?.feed.url || "";

  const copyFeedUrl = async () => {
    if (!feedUrl) return;
    try {
      await navigator.clipboard.writeText(feedUrl);
      toast.success("Feed URL copied");
    } catch {
      toast.error("Could not copy URL");
    }
  };

  const openFeed = () => {
    if (!feedUrl) return;
    window.open(feedUrl, "_blank", "noopener,noreferrer");
  };

  const counts = useMemo(() => data?.products.syncCounts, [data]);

  if (statusQ.isLoading) return <Skeleton className="h-96 w-full" />;

  if (statusQ.isError || !data) {
    return (
      <div>
        <PageHeader
          title="Meta Integration"
          description="Facebook / Instagram / WhatsApp product catalog"
        />
        <Card>
          <CardContent className="flex items-start gap-3 p-6 text-sm text-red-700">
            <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-medium">Could not load Meta integration status</p>
              <p className="mt-1 text-red-600">{getErrorMessage(statusQ.error)}</p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Meta Integration"
        description="Product catalog feed for Meta Commerce Manager (Facebook, Instagram, WhatsApp)"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={copyFeedUrl} disabled={!feedUrl}>
              <Copy className="mr-2 h-4 w-4" />
              Copy Feed URL
            </Button>
            <Button type="button" variant="outline" onClick={openFeed} disabled={!feedUrl}>
              <ExternalLink className="mr-2 h-4 w-4" />
              View Product Feed
            </Button>
            <Button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${refresh.isPending ? "animate-spin" : ""}`} />
              Refresh Feed
            </Button>
          </div>
        }
      />

      <Card className="border-sky-100 bg-sky-50/60">
        <CardContent className="flex gap-3 p-4 text-sm text-sky-950">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
          <div>
            <p className="font-medium">How synchronization works</p>
            <p className="mt-1 text-sky-900/90">
              Your store database is the source of truth. The feed endpoint always reflects the
              latest published products. Meta Commerce Manager pulls the feed on its schedule —
              regenerating the feed here does not push into Meta by itself. Direct API sync is
              separate and only available when Graph API credentials are configured.
            </p>
          </div>
        </CardContent>
      </Card>

      {data.organicAutoPost && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Organic IG + Facebook queue (Lebanon-safe)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-gray-600">
              New or newly-activated products with a public HTTPS image join a queue. The API posts
              up to <strong>{data.organicAutoPost.dailyLimit ?? 50}/day</strong>. Routine edits sync
              the catalog only — they do not re-post to IG/Facebook.
            </p>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Auto-post enabled</span>
              <span>{data.organicAutoPost.enabled ? "Yes" : "No"}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Credentials</span>
              <span>
                {data.organicAutoPost.configured ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> Ready
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-800">
                    <AlertTriangle className="h-4 w-4" /> Incomplete
                  </span>
                )}
              </span>
            </div>
            <div className="grid gap-2 text-sm sm:grid-cols-3">
              <div className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                <div className="text-xs text-gray-500">Posted today</div>
                <div className="font-medium">
                  {data.organicAutoPost.postedToday ?? 0} / {data.organicAutoPost.dailyLimit ?? 50}
                </div>
              </div>
              <div className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                <div className="text-xs text-gray-500">Remaining today</div>
                <div className="font-medium">{data.organicAutoPost.remainingToday ?? "—"}</div>
              </div>
              <div className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                <div className="text-xs text-gray-500">Pending in queue</div>
                <div className="font-medium">{data.organicAutoPost.pendingTotal ?? "—"}</div>
              </div>
            </div>
            <div className="grid gap-1 text-xs text-gray-500 sm:grid-cols-3">
              <span>IG user id: {data.organicAutoPost.igUserIdConfigured ? "set" : "missing"}</span>
              <span>Page id: {data.organicAutoPost.pageIdConfigured ? "set" : "missing"}</span>
              <span>Token: {data.organicAutoPost.tokenConfigured ? "set" : "missing"}</span>
            </div>
            <p className="text-xs text-gray-500">{data.organicAutoPost.note}</p>
            <Button
              type="button"
              variant="outline"
              disabled={
                organicBatch.isPending ||
                !data.organicAutoPost.enabled ||
                !data.organicAutoPost.configured ||
                data.organicAutoPost.batchRunning
              }
              onClick={() => organicBatch.mutate()}
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${organicBatch.isPending ? "animate-spin" : ""}`}
              />
              Run today&apos;s remaining batch
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Integration status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Catalog connection</span>
              <StatusBadge status={data.integration.catalogConnectionStatus} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Catalog auto-sync on admin save</span>
              <span>
                {data.integration.catalogAutoSyncReady ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> Ready
                  </span>
                ) : data.integration.directApiConfigured ? (
                  <span className="inline-flex items-center gap-1 text-amber-800">
                    <AlertTriangle className="h-4 w-4" /> Off
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-800">
                    <AlertTriangle className="h-4 w-4" /> Needs Catalog ID
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Feed enabled</span>
              <span>{data.feed.enabled ? "Yes" : "No"}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Feed token</span>
              <span>{data.integration.feedTokenConfigured ? "Configured" : "Missing"}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Catalog ID / Access token</span>
              <span className="text-xs text-gray-600">
                {data.integration.catalogIdConfigured ? "ID set" : "ID missing"} ·{" "}
                {data.integration.accessTokenConfigured ? "token set" : "token missing"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-600">Meta catalog verified</span>
              <span className="inline-flex items-center gap-1 text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5" />
                Not verified
              </span>
            </div>
            <p className="rounded-md bg-gray-50 p-3 text-xs text-gray-600">
              {data.integration.catalogAutoSyncNote || data.integration.note}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Catalog metrics</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-600">Eligible published products</span>
              <span className="font-medium">{data.products.eligiblePublished}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Last feed items</span>
              <span className="font-medium">{data.feed.lastItemCount ?? "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Last feed generation</span>
              <span className="text-right">{formatDate(data.feed.lastGeneratedAt)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Pending (API queue)</span>
              <span>{counts?.pending ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">API synced (verifiable)</span>
              <span>{counts?.synced ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">API failed</span>
              <span className={counts?.failed ? "font-medium text-red-600" : ""}>
                {counts?.failed ?? 0}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Direct API sync</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-gray-600">Available</span>
              {data.directApi.available ? (
                <span className="inline-flex items-center gap-1 text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" /> Yes
                </span>
              ) : (
                <span className="text-gray-500">No — feed mode only</span>
              )}
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Graph API</span>
              <span>{data.directApi.graphApiVersion || "—"}</span>
            </div>
            <Button
              type="button"
              className="w-full"
              disabled={!data.directApi.available || syncAll.isPending}
              onClick={() => syncAll.mutate()}
            >
              Sync All Products
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setShowFailed((v) => !v)}
            >
              {showFailed ? "Hide Failed Products" : "View Failed Products"}
            </Button>
            {!data.directApi.available && (
              <p className="text-xs text-gray-500">
                Set <code className="rounded bg-gray-100 px-1">META_ACCESS_TOKEN</code> and{" "}
                <code className="rounded bg-gray-100 px-1">META_CATALOG_ID</code> on the API
                server to enable near-real-time Catalog Batch sync.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Product feed URL</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="break-all rounded-md border bg-gray-50 p-3 font-mono text-xs text-gray-800">
            {feedUrl || "Configure PUBLIC_API_URL / feed token to display URL"}
          </p>
          <p className="text-xs text-gray-500">
            Format: {data.feed.format}. Paste this URL into Meta Commerce Manager → Catalog →
            Data sources → Scheduled feed. Visible to administrators only.
          </p>
          {data.feed.lastError && (
            <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              Last feed error: {data.feed.lastError}
            </p>
          )}
        </CardContent>
      </Card>

      {showFailed && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Failed products</CardTitle>
          </CardHeader>
          <CardContent>
            {failedQ.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : (failedQ.data?.data || []).length === 0 ? (
              <p className="text-sm text-gray-500">No failed API sync records.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-2 py-2">ID</th>
                      <th className="px-2 py-2">Name</th>
                      <th className="px-2 py-2">Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(failedQ.data?.data || []).map((p) => (
                      <tr key={p.id} className="border-b last:border-0">
                        <td className="px-2 py-2">{p.id}</td>
                        <td className="px-2 py-2">{p.name}</td>
                        <td className="px-2 py-2 text-red-600">{p.lastSyncError || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent sync / feed logs</CardTitle>
        </CardHeader>
        <CardContent>
          {logsQ.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : (logsQ.data?.data || []).length === 0 ? (
            <p className="text-sm text-gray-500">No logs yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b text-xs uppercase text-gray-500">
                  <tr>
                    <th className="px-2 py-2">When</th>
                    <th className="px-2 py-2">Action</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {(logsQ.data?.data || []).map((log) => (
                    <tr key={log.id} className="border-b last:border-0">
                      <td className="whitespace-nowrap px-2 py-2">{formatDate(log.createdAt)}</td>
                      <td className="px-2 py-2">{log.action}</td>
                      <td className="px-2 py-2">{log.status}</td>
                      <td className="px-2 py-2 text-gray-600">{log.message || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
