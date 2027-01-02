import { useEffect, useState } from 'react';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Label } from './ui/Label';

interface PermanentDeleteDialogProps {
  open: boolean;
  customerLabel: string;
  confirmHint: string;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: (confirm: string) => void;
}

export function PermanentDeleteDialog({
  open,
  customerLabel,
  confirmHint,
  loading,
  onCancel,
  onConfirm,
}: PermanentDeleteDialogProps) {
  const [value, setValue] = useState('');

  useEffect(() => {
    if (open) setValue('');
  }, [open]);

  if (!open) return null;

  const ready =
    value.trim().toUpperCase() === 'DELETE' ||
    value.trim().toLowerCase() === confirmHint.trim().toLowerCase();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onCancel} />
      <div className="relative w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-gray-900">Delete permanently?</h2>
        <p className="mt-2 text-sm text-gray-500">
          This permanently erases {customerLabel}&apos;s account and personal data, including addresses,
          cart, wishlist, and login sessions. Orders stay for sales records and show as Deleted customer.
          Reviews stay under Deleted customer. This cannot be undone.
        </p>
        <div className="mt-4">
          <Label htmlFor="permanent-delete-confirm">
            Type {confirmHint || 'DELETE'} or DELETE to confirm
          </Label>
          <Input
            id="permanent-delete-confirm"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="off"
            disabled={loading}
            placeholder={confirmHint || 'DELETE'}
          />
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant="danger" loading={loading} disabled={!ready} onClick={() => onConfirm(value.trim())}>
            Delete permanently
          </Button>
        </div>
      </div>
    </div>
  );
}
