import React, { useState, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { BranchProvider, useBranch } from './context/BranchContext';
import AppLayout from './components/layout/AppLayout';

import LoginView from './views/LoginView';
import TodayView from './views/TodayView';
import WeighbridgeView from './views/WeighbridgeView';
import StatementView from './views/StatementView';
import RatesView from './views/RatesView';
import BillingView from './views/BillingView';
import AccountsView from './views/AccountsView';
import MastersView from './views/MastersView';
import NotificationsView from './views/NotificationsView';
import LockedSlipModal from './views/LockedSlipModal';
import { initSyncManager } from './services/syncManager';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 24 * 60 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function MainApp() {
  const { isAuthenticated } = useAuth();
  const { currentRole } = useBranch();

  const [activeTab, setActiveTab] = useState('statement');
  const [editingEntry, setEditingEntry] = useState(null);
  const [lockedModalEntry, setLockedModalEntry] = useState(null);
  const [selectedRateEntryId, setSelectedRateEntryId] = useState(null);
  const [rateReturnTab, setRateReturnTab] = useState(null);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [showInstallBanner, setShowInstallBanner] = useState(false);

  // Capture PWA install prompt (Android / Desktop Chrome & Edge)
  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    const alreadyInstalled = localStorage.getItem('pwa_installed') === '1';
    const dismissed = localStorage.getItem('pwa_install_dismissed') === '1';
    if (isStandalone || alreadyInstalled || dismissed) return;

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
      setShowInstallBanner(true);
    };
    const handleAppInstalled = () => {
      localStorage.setItem('pwa_installed', '1');
      setInstallPrompt(null);
      setShowInstallBanner(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      localStorage.setItem('pwa_installed', '1');
      setInstallPrompt(null);
      setShowInstallBanner(false);
    }
  };

  // Refetch active queries (entries, notifications, bell badge) when a Web Push arrives
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handleSwMessage = (event) => {
      if (event.data?.type === 'PUSH_RECEIVED') {
        queryClient.invalidateQueries();
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, []);

  // Set default tab based on the user's role upon login
  useEffect(() => {
    if (isAuthenticated && currentRole) {
      if (currentRole === 'owner') {
        setActiveTab('rates');
      } else if (currentRole === 'staffAdmin') {
        setActiveTab('today');
      } else if (currentRole === 'billingAdmin') {
        setActiveTab('billing');
      }
    }
  }, [isAuthenticated, currentRole]);

  // Service Worker Registration for PWA Standalone & Web Push
  useEffect(() => {
    initSyncManager(queryClient);

    if ('serviceWorker' in navigator) {
      if (import.meta.env.DEV) {
        // In local development, unregister old service workers so Vite HMR and styles load fresh
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          for (const reg of registrations) {
            reg.unregister();
            console.log('[PWA] Unregistered dev Service Worker:', reg.scope);
          }
        });
        // Clear old caches that may be holding unstyled HTML/CSS
        if ('caches' in window) {
          caches.keys().then((names) => {
            for (const name of names) {
              caches.delete(name);
            }
          });
        }
      } else {
        window.addEventListener('load', () => {
          navigator.serviceWorker
            .register('/sw.js')
            .then((reg) => {
              console.log('[PWA] Service Worker registered with scope:', reg.scope);
            })
            .catch((err) => {
              console.warn('[PWA] Service Worker registration failed:', err);
            });
        });
      }
    }
  }, []);

  if (!isAuthenticated) {
    return <LoginView />;
  }

  return (
    <AppLayout activeTab={activeTab} onSelectTab={setActiveTab}>
      {/* Staff Admin & Owner Intake Views */}
      {activeTab === 'today' && (
        <TodayView
          onNewEntry={() => {
            setEditingEntry(null);
            setActiveTab('new');
          }}
          onEditEntry={(entry) => {
            setEditingEntry(entry);
            setActiveTab('new');
          }}
          onViewLockedEntry={(entry) => setLockedModalEntry(entry)}
          onNavigateToRates={(id) => {
            setSelectedRateEntryId(id || null);
            setRateReturnTab('today');
            setActiveTab('rates');
          }}
        />
      )}

      {activeTab === 'new' && (
        <WeighbridgeView
          editEntry={editingEntry}
          onEntryCreated={() => {
            queryClient.invalidateQueries({ queryKey: ['entries'] });
            setEditingEntry(null);
            if (currentRole === 'owner') {
              setActiveTab('rates');
            } else if (currentRole === 'billingAdmin') {
              setActiveTab('statement');
            } else {
              setActiveTab('today');
            }
          }}
          onCancel={() => {
            setEditingEntry(null);
            if (currentRole === 'owner') {
              setActiveTab('rates');
            } else if (currentRole === 'billingAdmin') {
              setActiveTab('statement');
            } else {
              setActiveTab('today');
            }
          }}
        />
      )}

      {/* Owner & Shared Views */}
      {activeTab === 'statement' && (
        <StatementView
          onNavigateToRates={(id) => {
            setSelectedRateEntryId(id || null);
            setRateReturnTab('statement');
            setActiveTab('rates');
          }}
          onNewEntry={() => {
            setEditingEntry(null);
            setActiveTab('new');
          }}
          onEditEntry={(entry) => {
            setEditingEntry(entry);
            setActiveTab('new');
          }}
        />
      )}

      {activeTab === 'rates' && (
        <RatesView
          initialEntryId={selectedRateEntryId}
          onDone={(reason = 'saved') => {
            setSelectedRateEntryId(null);
            if (rateReturnTab) {
              const target = rateReturnTab;
              setRateReturnTab(null);
              setActiveTab(target);
            } else if (reason === 'back') {
              setActiveTab(currentRole === 'billingAdmin' ? 'billing' : 'statement');
            } else if (currentRole === 'billingAdmin') {
              setActiveTab('billing');
            } else if (currentRole === 'owner') {
              setActiveTab('rates');
            } else {
              setActiveTab('statement');
            }
          }}
        />
      )}

      {activeTab === 'accounts' && <AccountsView />}

      {/* Billing Views */}
      {activeTab === 'billing' && (
        <BillingView
          onEditRates={(id) => {
            setSelectedRateEntryId(id);
            setRateReturnTab('billing');
            setActiveTab('rates');
          }}
          onNewEntry={() => {
            setEditingEntry(null);
            setActiveTab('new');
          }}
          onEditEntry={(entry) => {
            setEditingEntry(entry);
            setActiveTab('new');
          }}
        />
      )}

      {activeTab === 'masters' && currentRole !== 'staffAdmin' && <MastersView />}

      {activeTab === 'notifications' && <NotificationsView />}

      {showInstallBanner && installPrompt && (
        <div className="fixed bottom-20 left-4 right-4 z-40 mx-auto max-w-md rounded-2xl border border-slate-800 bg-slate-900/95 p-3.5 text-white shadow-xl backdrop-blur flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/icon-192.png"
              alt="Tally Fish"
              className="h-10 w-10 rounded-xl bg-white p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">Install Tally Fish</p>
              <p className="text-xs text-slate-300 truncate">Offline access &amp; instant push alerts</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                localStorage.setItem('pwa_install_dismissed', '1');
                setShowInstallBanner(false);
              }}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Later
            </button>
            <button
              type="button"
              onClick={handleInstallClick}
              className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-sky-400"
            >
              Install
            </button>
          </div>
        </div>
      )}

      {/* Locked Entry Modal when clicked by staff or admin */}
      {lockedModalEntry && (
        <LockedSlipModal
          entry={lockedModalEntry}
          onClose={() => setLockedModalEntry(null)}
          onEditEntry={
            currentRole === 'owner' || currentRole === 'billingAdmin'
              ? (entry) => {
                  setEditingEntry(entry);
                  setActiveTab('new');
                }
              : null
          }
          onDeleteEntry={
            currentRole === 'owner' || currentRole === 'billingAdmin'
              ? async (entry) => {
                  if (window.confirm(`Are you sure you want to delete slip #${entry.slip_no || entry.daily_sl_no}?`)) {
                    await api.delete(`/entries/${entry.id}`);
                    await queryClient.invalidateQueries({ queryKey: ['entries'] });
                    setLockedModalEntry(null);
                  }
                }
              : null
          }
        />
      )}
    </AppLayout>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BranchProvider>
          <MainApp />
        </BranchProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
