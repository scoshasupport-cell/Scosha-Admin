import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api } from '@/lib/api';
import { getErrorMessage } from '@/lib/utils';
import type { ApiResponse, StoreSettings } from '@/types';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ConfirmDialog';

const PHONE_RE = /^\+[1-9]\d{7,14}$/;

type WhatsAppStatus = {
  settings: {
    whatsappAlertsEnabled: boolean;
    whatsappSenderNumber: string;
    whatsappAlertNumbers: string[];
    whatsappGroupName: string;
  };
  notifier: {
    status: 'disconnected' | 'pairing' | 'connected';
    linkedNumber?: string | null;
    groupName?: string | null;
    groupJid?: string | null;
    lastError?: string | null;
    lastMessageAt?: string | null;
    pairingCode?: string | null;
  } | null;
  notifierError?: string | null;
};

function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits ? `+${digits}` : '';
}

function statusTone(status?: string | null): 'success' | 'warning' | 'muted' | 'danger' {
  if (status === 'connected') return 'success';
  if (status === 'pairing') return 'warning';
  if (status === 'disconnected') return 'muted';
  return 'danger';
}

export function WhatsAppAlertsCard({ settings }: { settings?: StoreSettings }) {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(Boolean(settings?.whatsappAlertsEnabled));
  const [sender, setSender] = useState(settings?.whatsappSenderNumber || '');
  const [groupName, setGroupName] = useState(settings?.whatsappGroupName || 'SCOSHA Orders');
  const [numbers, setNumbers] = useState<string[]>(settings?.whatsappAlertNumbers || []);
  const [draftNumber, setDraftNumber] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  useEffect(() => {
    setEnabled(Boolean(settings?.whatsappAlertsEnabled));
    setSender(settings?.whatsappSenderNumber || '');
    setGroupName(settings?.whatsappGroupName || 'SCOSHA Orders');
    setNumbers(Array.isArray(settings?.whatsappAlertNumbers) ? settings.whatsappAlertNumbers : []);
  }, [settings]);

  const statusQ = useQuery({
    queryKey: ['whatsapp-status'],
    queryFn: async () => (await api.get<ApiResponse<WhatsAppStatus>>('/admin/whatsapp/status')).data.data,
    refetchInterval: (query) => {
      const status = query.state.data?.notifier?.status;
      if (pairingCode || status === 'pairing') return 2000;
      return 8000;
    },
  });

  const connection = statusQ.data?.notifier?.status || (statusQ.data?.notifierError ? 'disconnected' : 'disconnected');
  const linkedNumber = statusQ.data?.notifier?.linkedNumber;
  const lastError = statusQ.data?.notifier?.lastError || statusQ.data?.notifierError;

  useEffect(() => {
    if (statusQ.data?.notifier?.status === 'connected') {
      setPairingCode(null);
      setQr(null);
    } else if (statusQ.data?.notifier?.pairingCode) {
      setPairingCode(statusQ.data.notifier.pairingCode);
    }
  }, [statusQ.data]);

  const pairingActive = connection === 'pairing' || Boolean(pairingCode);

  const save = useMutation({
    mutationFn: async () => {
      const senderNorm = sender.trim() ? normalizePhone(sender) : '';
      if (senderNorm && !PHONE_RE.test(senderNorm)) {
        throw new Error('Spare sender number must use international format, e.g. +961…');
      }
      return api.put('/admin/settings', {
        whatsappAlertsEnabled: enabled,
        whatsappSenderNumber: senderNorm,
        whatsappAlertNumbers: numbers,
        whatsappGroupName: groupName.trim() || 'SCOSHA Orders',
      });
    },
    onSuccess: () => {
      toast.success('WhatsApp settings saved');
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const pair = useMutation({
    mutationFn: async () => {
      const senderNorm = normalizePhone(sender);
      if (!PHONE_RE.test(senderNorm)) {
        throw new Error('Enter the spare sender number in international format first');
      }
      await save.mutateAsync();
      return api.post<ApiResponse<{ pairingCode?: string | null; qr?: string | null }>>('/admin/whatsapp/pair', {
        phone: senderNorm,
      });
    },
    onSuccess: (res) => {
      const code = res.data.data?.pairingCode || null;
      setPairingCode(code);
      setQr(res.data.data?.qr || null);
      toast.success(code ? 'Pairing code ready' : 'Pairing started. Waiting for the code…');
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status'] });
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Could not start WhatsApp pairing')),
  });

  const setupGroup = useMutation({
    mutationFn: async () => {
      await save.mutateAsync();
      return api.post('/admin/whatsapp/setup-group', {
        groupName: groupName.trim() || 'SCOSHA Orders',
        participants: numbers,
      });
    },
    onSuccess: (res) => {
      const failed = res.data?.data?.failed || [];
      if (failed.length) {
        toast.error(`Group ready, but ${failed.length} number(s) could not be added`);
      } else {
        toast.success('WhatsApp group is ready');
      }
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const testMessage = useMutation({
    mutationFn: async () => api.post('/admin/whatsapp/test'),
    onSuccess: () => toast.success('Test message sent'),
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const unlink = useMutation({
    mutationFn: async () => api.post('/admin/whatsapp/unlink'),
    onSuccess: () => {
      setConfirmUnlink(false);
      setPairingCode(null);
      toast.success('Phone unlinked');
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const groupedCode = useMemo(() => {
    if (!pairingCode) return '';
    const clean = pairingCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : pairingCode;
  }, [pairingCode]);

  function addNumber() {
    const next = normalizePhone(draftNumber);
    if (!PHONE_RE.test(next)) {
      toast.error('Use international format, e.g. +961…');
      return;
    }
    if (numbers.includes(next)) {
      toast.error('That number is already on the list');
      return;
    }
    setNumbers((prev) => [...prev, next]);
    setDraftNumber('');
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle>WhatsApp alerts</CardTitle>
          <Badge tone={statusTone(connection)}>{connection}</Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-gray-500">
            New orders can be posted to a WhatsApp group from a spare phone linked to the server.
            Numbers stay in store settings and are never stored in the public repo.
          </p>

          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Send a WhatsApp message for every new order
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label>Spare sender number</Label>
              <Input
                value={sender}
                onChange={(e) => setSender(e.target.value)}
                placeholder="+961…"
                autoComplete="off"
              />
            </div>
            <div>
              <Label>Group name</Label>
              <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="SCOSHA Orders" />
            </div>
          </div>

          <div>
            <Label>Receiving numbers</Label>
            <div className="flex gap-2">
              <Input
                value={draftNumber}
                onChange={(e) => setDraftNumber(e.target.value)}
                placeholder="+961…"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addNumber();
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addNumber}>
                Add
              </Button>
            </div>
            <ul className="mt-2 space-y-1">
              {numbers.map((phone) => (
                <li key={phone} className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-sm">
                  <span>{phone}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setNumbers((prev) => prev.filter((n) => n !== phone))}>
                    Remove
                  </Button>
                </li>
              ))}
              {!numbers.length && <li className="text-sm text-gray-400">No receiving numbers yet.</li>}
            </ul>
          </div>

          <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-sm text-gray-600">
            <div>Linked number: {linkedNumber || '—'}</div>
            <div>Group: {statusQ.data?.notifier?.groupName || groupName} {statusQ.data?.notifier?.groupJid ? `(${statusQ.data.notifier.groupJid})` : ''}</div>
            <div>Last message: {statusQ.data?.notifier?.lastMessageAt || '—'}</div>
            {lastError && <div className="mt-1 text-amber-700">{lastError}</div>}
          </div>

          {pairingActive && !pairingCode && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
              Waiting for WhatsApp to issue a pairing code…
            </div>
          )}

          {pairingCode && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-center">
              <div className="text-xs font-medium uppercase tracking-wide text-amber-700">Pairing code</div>
              <div className="mt-2 font-mono text-4xl font-semibold tracking-[0.2em] text-gray-900">{groupedCode}</div>
              <ol className="mt-4 list-decimal space-y-1 pl-5 text-left text-sm text-gray-700">
                <li>On the spare phone, open WhatsApp.</li>
                <li>Go to Settings → Linked devices → Link a device.</li>
                <li>Tap Link with phone number instead.</li>
                <li>Enter this code.</li>
              </ol>
              {!pairingCode && qr && (
                <p className="mt-3 break-all text-xs text-gray-500">QR fallback: {qr}</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => save.mutate()} loading={save.isPending}>
              Save WhatsApp settings
            </Button>
            <Button type="button" variant="outline" onClick={() => pair.mutate()} loading={pair.isPending} disabled={connection === 'connected'}>
              Link phone
            </Button>
            <Button type="button" variant="outline" onClick={() => setupGroup.mutate()} loading={setupGroup.isPending}>
              Create/Update group
            </Button>
            <Button type="button" variant="outline" onClick={() => testMessage.mutate()} loading={testMessage.isPending}>
              Send test message
            </Button>
            <Button type="button" variant="danger" onClick={() => setConfirmUnlink(true)}>
              Unlink phone
            </Button>
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmUnlink}
        title="Unlink the spare phone?"
        description="This logs the server out of WhatsApp and wipes the saved session so you can link a different number."
        confirmLabel="Unlink phone"
        danger
        loading={unlink.isPending}
        onConfirm={() => unlink.mutate()}
        onCancel={() => setConfirmUnlink(false)}
      />
    </>
  );
}
