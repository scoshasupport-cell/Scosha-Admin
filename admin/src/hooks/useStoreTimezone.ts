import { useEffect, useSyncExternalStore } from 'react';
import {
  getStoreTimezone,
  loadStoreTimezone,
  subscribeStoreTimezone,
} from '@/lib/timezone';

export function useStoreTimezone() {
  const timezone = useSyncExternalStore(subscribeStoreTimezone, getStoreTimezone, getStoreTimezone);

  useEffect(() => {
    void loadStoreTimezone();
  }, []);

  return timezone;
}
