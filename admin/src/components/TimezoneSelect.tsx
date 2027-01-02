import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatTimezoneLabel, listTimeZones } from '@/lib/timezone';

type TimezoneSelectProps = {
  value?: string;
  onChange: (value: string) => void;
  id?: string;
};

export function TimezoneSelect({ value, onChange, id }: TimezoneSelectProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const zones = useMemo(() => listTimeZones(value), [value]);
  const selected = value && zones.includes(value) ? value : value || '';
  const selectedLabel = selected ? formatTimezoneLabel(selected) : 'Select a timezone';

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return zones;
    return zones.filter((zone) => {
      const label = formatTimezoneLabel(zone).toLowerCase();
      return zone.toLowerCase().includes(needle) || label.includes(needle);
    });
  }, [query, zones]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => searchRef.current?.focus(), 0);
    }
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex h-10 w-full items-center justify-between rounded-lg border border-gray-300 bg-white px-3 py-2 text-left text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
      >
        <span className={cn(!selected && 'text-gray-400')}>{selectedLabel}</span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-gray-400" />
      </button>

      {open ? (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
          <div className="border-b border-gray-100 p-2">
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search timezones"
              className="flex h-9 w-full rounded-md border border-gray-300 px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </div>
          <ul role="listbox" className="max-h-64 overflow-auto py-1">
            {filtered.length ? (
              filtered.map((zone) => {
                const active = zone === selected;
                return (
                  <li key={zone}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onChange(zone);
                        setOpen(false);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-gray-50',
                        active && 'bg-gray-50 font-medium'
                      )}
                    >
                      <span>{formatTimezoneLabel(zone)}</span>
                      {active ? <Check className="h-4 w-4 text-brand" /> : null}
                    </button>
                  </li>
                );
              })
            ) : (
              <li className="px-3 py-2 text-sm text-gray-500">No matching timezone</li>
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
