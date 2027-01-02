import { useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuthStore } from '@/lib/auth-store';
import { startAdminSessionKeepAlive } from '@/lib/api';
import { useStoreTimezone } from '@/hooks/useStoreTimezone';
import { Sidebar } from './Sidebar';
import { Header } from './Header';

export function AdminLayout() {
  const ready = useAuthStore((s) => s.ready);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  useStoreTimezone();

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    return startAdminSessionKeepAlive();
  }, [isAuthenticated]);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-gray-500">
        Loading…
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="flex min-h-screen bg-gray-50">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header onMenu={() => setSidebarOpen(true)} />
        <main className="flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
