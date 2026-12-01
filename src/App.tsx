import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthView } from './components/AuthView';
import { AdminLayout, type AdminTab } from './components/AdminLayout';
import { DriverLayout, type DriverTab } from './components/DriverLayout';
import { OfflineBanner } from './components/shared/PWAStatusBar';

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function parseVehicleTripDeepLink(pathname: string): {
  vehicleId: number | null;
  qrCode: string | null;
} {
  const codeMatch = /^\/v\/([a-zA-Z0-9_-]{4,64})$/.exec(pathname);
  if (codeMatch) {
    return { vehicleId: null, qrCode: codeMatch[1] };
  }
  const idMatch = /^\/vehicles\/(\d+)\/trip$/.exec(pathname);
  if (idMatch) {
    const id = Number(idMatch[1]);
    if (Number.isInteger(id) && id > 0) {
      return { vehicleId: id, qrCode: null };
    }
  }
  return { vehicleId: null, qrCode: null };
}

function isVehicleDeepLink(pathname: string): boolean {
  const parsed = parseVehicleTripDeepLink(pathname);
  return parsed.vehicleId !== null || parsed.qrCode !== null;
}

function AppRouter() {
  const { user } = useAuth();
  const [path, setPath] = useState<string>(() => normalizePath(window.location.pathname));
  const [pendingDeepLink, setPendingDeepLink] = useState<string | null>(() => {
    const initial = normalizePath(window.location.pathname);
    return isVehicleDeepLink(initial) ? initial : null;
  });

  useEffect(() => {
    const onPopState = () => {
      const next = normalizePath(window.location.pathname);
      setPath(next);
      if (!user && isVehicleDeepLink(next)) {
        setPendingDeepLink(next);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [user]);

  const navigate = useCallback((nextPath: string) => {
    const normalized = normalizePath(nextPath);
    if (window.location.pathname !== normalized) {
      window.history.pushState(null, '', normalized);
    }
    setPath(normalized);
  }, []);

  useEffect(() => {
    if (!user) {
      if (isVehicleDeepLink(path)) {
        setPendingDeepLink(path);
      }
      if (path !== '/login' && path !== '/') {
        navigate('/login');
      }
      return;
    }

    if (path === '/' || path === '/login') {
      if (pendingDeepLink) {
        const target = pendingDeepLink;
        setPendingDeepLink(null);
        navigate(target);
      } else {
        navigate(user.role === 'ADMIN' ? '/admin' : '/driver');
      }
    }
  }, [user, path, pendingDeepLink, navigate]);

  if (!user) {
    return (
      <AuthView
        pendingQrDeepLink={pendingDeepLink !== null}
        onAuthenticated={(role) => {
          if (pendingDeepLink) {
            const target = pendingDeepLink;
            setPendingDeepLink(null);
            navigate(target);
            return;
          }
          navigate(role === 'ADMIN' ? '/admin' : '/driver');
        }}
      />
    );
  }

  const isAdminPath = path === '/admin' || path.startsWith('/admin/');

  if (isAdminPath && user.role !== 'ADMIN') {
    return (
      <DriverLayout
        activeTab="home"
        deniedAdminAccess={true}
        onNavigate={navigate}
      />
    );
  }

  if (isAdminPath && user.role === 'ADMIN') {
    let adminTab: AdminTab = 'overview';
    if (path === '/admin/trips') adminTab = 'trips';
    else if (path === '/admin/reports') adminTab = 'reports';
    else if (path === '/admin/corrections') adminTab = 'corrections';
    else if (path === '/admin/vehicles') adminTab = 'vehicles';
    else if (path === '/admin/qr-labels') adminTab = 'qr-labels';
    else if (path === '/admin/drivers') adminTab = 'drivers';
    else if (path === '/admin/audit-logs') adminTab = 'audit';
    else if (path === '/admin/settings') adminTab = 'settings';
    else if (path === '/admin/account') adminTab = 'account';
    return <AdminLayout activeTab={adminTab} onNavigate={navigate} />;
  }

  const deepLink = parseVehicleTripDeepLink(path);
  let driverTab: DriverTab = 'home';
  if (path === '/driver/trips') driverTab = 'trips';
  else if (path === '/driver/account') driverTab = 'account';

  return (
    <DriverLayout
      activeTab={driverTab}
      deepLinkVehicleId={deepLink.vehicleId}
      deepLinkQrCode={deepLink.qrCode}
      deniedAdminAccess={false}
      onNavigate={navigate}
    />
  );
}

export default function App() {
  return (
    <AuthProvider>
      <OfflineBanner />
      <AppRouter />
    </AuthProvider>
  );
}
