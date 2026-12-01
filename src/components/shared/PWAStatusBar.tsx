import { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Button } from '../ui/button';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <Button
        variant="outline"
        size={compact ? 'sm' : 'default'}
        onClick={() => void install()}
        className="print:hidden"
      >
        <Download className="w-4 h-4" />
        <span>Install App</span>
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button
          variant="outline"
          size={compact ? 'sm' : 'default'}
          onClick={() => setShowIOSGuide(true)}
          className="print:hidden"
        >
          <Smartphone className="w-4 h-4" />
          <span>Install on Phone</span>
        </Button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <h2 id="ios-install-title" className="text-base font-semibold text-slate-900">
                  Install FleetKM on iPhone / iPad
                </h2>
                <button
                  type="button"
                  aria-label="Close install instructions"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-2 text-sm text-slate-700 list-decimal pl-5">
                <li>
                  Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong>Add</strong> to launch FleetKM like an app.
                </li>
              </ol>
              <Button className="w-full" size="lg" onClick={() => setShowIOSGuide(false)}>
                Got it
              </Button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      className="sticky top-0 z-50 bg-amber-600 text-white px-4 py-2.5 text-xs sm:text-sm font-medium flex items-center justify-center gap-2 border-b border-amber-700 print:hidden"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        You are offline. Private fleet data is not cached and entries will not submit — anything you
        typed stays on screen until your connection returns.
      </span>
    </div>
  );
}
