import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Building2,
  CreditCard,
  FileBarChart2,
  GitCompareArrows,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Settings,
  ShieldAlert,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LandingPage } from './components/LandingPage';
import { OnboardingView } from './components/OnboardingView';
import { DashboardView } from './components/DashboardView';
import { ImportWizardView } from './components/ImportWizardView';
import { ReconciliationView } from './components/ReconciliationView';
import { DiscrepanciesView } from './components/DiscrepanciesView';
import { MastersWorkspaceView } from './components/MastersWorkspaceView';
import { ReportsView } from './components/ReportsView';
import { SettingsAndBillingView } from './components/SettingsAndBillingView';
import { SuperAdminView } from './components/SuperAdminView';
import { apiRequest } from './lib/api';
import { humanizeRole } from './lib/format';
import type { ActiveNavSection } from './types/ledgerflow';

interface NotificationItem {
  id: number;
  type: string;
  title: string;
  message: string;
  linkPath: string;
  isRead: boolean;
  createdAt: string;
}

const WorkspaceShell: React.FC = () => {
  const {
    firebaseUser,
    profile,
    organizations,
    activeOrg,
    companies,
    activeCompanyId,
    loading,
    authBusy,
    signInWithGoogle,
    signOut,
    setActiveOrgId,
    setActiveCompanyId,
    toasts,
    dismissToast,
  } = useAuth();

  const [section, setSection] = useState<ActiveNavSection>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openedJobId, setOpenedJobId] = useState<number | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  const loadNotifications = useCallback(async () => {
    if (!activeOrg) return;
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>(
        `/api/organizations/${activeOrg.organizationId}/notifications`
      );
      setNotifications(res.notifications);
    } catch {
      // silent
    }
  }, [activeOrg]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications, section]);

  const markAllRead = async () => {
    if (!activeOrg) return;
    await apiRequest(`/api/organizations/${activeOrg.organizationId}/notifications/read-all`, {
      method: 'POST',
    });
    await loadNotifications();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center space-y-2">
          <p className="text-base font-bold text-slate-900">LedgerFlow</p>
          <p className="text-xs text-slate-500">Loading authenticated financial workspace...</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <>
        <LandingPage onStartAuth={signInWithGoogle} authBusy={authBusy} />
        <ToastStack toasts={toasts} dismiss={dismissToast} />
      </>
    );
  }

  if (!activeOrg || companies.length === 0) {
    return (
      <>
        <OnboardingView />
        <ToastStack toasts={toasts} dismiss={dismissToast} />
      </>
    );
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const navItems: { id: ActiveNavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'import', label: 'Import Data', icon: Upload },
    { id: 'reconciliations', label: 'Reconciliations', icon: GitCompareArrows },
    { id: 'discrepancies', label: 'Discrepancies', icon: AlertCircle },
    { id: 'vendors', label: 'Vendors (AP)', icon: Scale },
    { id: 'customers', label: 'Customers (AR)', icon: Users },
    { id: 'banking', label: 'Bank BRS', icon: Landmark },
    { id: 'branches', label: 'Branches', icon: Building2 },
    { id: 'reports', label: 'Reports', icon: FileBarChart2 },
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'billing', label: 'Billing', icon: CreditCard },
  ];

  if (profile?.isSuperAdmin) {
    navItems.push({ id: 'admin', label: 'Super Admin', icon: ShieldAlert });
  }

  const handleOpenJob = (jobId: number) => {
    setOpenedJobId(jobId);
    setSection('reconciliations');
  };

  const sectionTitle = navItems.find((n) => n.id === section)?.label || 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Deep Navy Collapsible Sidebar */}
      <aside
        className={`hidden md:flex flex-col bg-slate-900 text-slate-200 border-r border-slate-800 shrink-0 transition-all duration-150 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-60'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800">
          {!sidebarCollapsed && (
            <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
              LedgerFlow
            </span>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-1.5 text-slate-400 hover:text-white rounded-md cursor-pointer mx-auto md:mx-0"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 py-3 px-2 space-y-0.5 overflow-y-auto">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id !== 'reconciliations') setOpenedJobId(null);
                  setSection(item.id);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
                title={sidebarCollapsed ? item.label : undefined}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800">
          {!sidebarCollapsed && (
            <div className="mb-2 px-1">
              <p className="text-xs font-semibold text-white truncate">{profile?.fullName || profile?.email}</p>
              <p className="text-[11px] text-slate-400 truncate">{humanizeRole(activeOrg.role)}</p>
            </div>
          )}
          <button
            type="button"
            onClick={signOut}
            className="w-full flex items-center justify-center md:justify-start gap-2.5 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white rounded-lg cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden bg-slate-950/60 flex">
          <div className="w-64 bg-slate-900 text-white h-full flex flex-col">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800">
              <span className="font-bold">LedgerFlow</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-2 space-y-1 overflow-y-auto">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium ${
                    section === item.id ? 'bg-teal-700 text-white' : 'text-slate-300'
                  }`}
                >
                  <item.icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Contextual Workspace Header */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-semibold text-slate-900 truncate">{activeOrg.organizationName}</span>
              <span>/</span>
              <span className="truncate">{sectionTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {organizations.length > 1 && (
              <select
                aria-label="Switch Organization"
                value={activeOrg.organizationId}
                onChange={(e) => setActiveOrgId(Number(e.target.value))}
                className="hidden sm:block px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md max-w-[160px]"
              >
                {organizations.map((o) => (
                  <option key={o.organizationId} value={o.organizationId}>
                    {o.organizationName}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Active Company"
              value={activeCompanyId ?? ''}
              onChange={(e) => setActiveCompanyId(e.target.value ? Number(e.target.value) : null)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md max-w-[180px] text-slate-800"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1.5 py-0.2 bg-teal-700 text-white text-[10px] font-mono rounded-full">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllRead()}
                        className="text-[11px] font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <p className="p-5 text-xs text-center text-slate-500">No notifications yet.</p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`px-4 py-3 text-xs ${n.isRead ? 'bg-white' : 'bg-teal-50/40'}`}
                        >
                          <p className="font-semibold text-slate-900">{n.title}</p>
                          <p className="text-slate-600 mt-0.5 leading-relaxed">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {section === 'dashboard' && <DashboardView onNavigate={setSection} onOpenJob={handleOpenJob} />}
          {section === 'import' && <ImportWizardView />}
          {section === 'reconciliations' && (
            <ReconciliationView
              initialJobId={openedJobId}
              onClearInitialJob={() => setOpenedJobId(null)}
            />
          )}
          {section === 'discrepancies' && <DiscrepanciesView />}
          {section === 'vendors' && (
            <MastersWorkspaceView mode="vendors" onOpenJob={handleOpenJob} onNavigate={setSection} />
          )}
          {section === 'customers' && (
            <MastersWorkspaceView mode="customers" onOpenJob={handleOpenJob} onNavigate={setSection} />
          )}
          {section === 'banking' && (
            <MastersWorkspaceView mode="banking" onOpenJob={handleOpenJob} onNavigate={setSection} />
          )}
          {section === 'branches' && (
            <MastersWorkspaceView mode="branches" onOpenJob={handleOpenJob} onNavigate={setSection} />
          )}
          {section === 'reports' && <ReportsView />}
          {section === 'settings' && <SettingsAndBillingView initialTab="settings" />}
          {section === 'billing' && <SettingsAndBillingView initialTab="billing" />}
          {section === 'admin' && profile?.isSuperAdmin && <SuperAdminView />}
        </main>
      </div>

      <ToastStack toasts={toasts} dismiss={dismissToast} />
    </div>
  );
};

const ToastStack: React.FC<{
  toasts: { id: number; tone: 'success' | 'error' | 'info'; message: string }[];
  dismiss: (id: number) => void;
}> = ({ toasts, dismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`px-4 py-3 rounded-lg border text-xs font-medium shadow-md flex items-center justify-between gap-3 ${
            t.tone === 'error'
              ? 'bg-red-900 text-white border-red-800'
              : t.tone === 'success'
              ? 'bg-slate-900 text-white border-slate-800'
              : 'bg-white text-slate-900 border-slate-300'
          }`}
        >
          <span>{t.message}</span>
          <button type="button" onClick={() => dismiss(t.id)} className="opacity-70 hover:opacity-100 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <WorkspaceShell />
    </AuthProvider>
  );
}
