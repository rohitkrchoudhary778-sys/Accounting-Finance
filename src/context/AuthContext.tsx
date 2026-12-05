import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as fbSignOut, User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { apiRequest } from '../lib/api';
import type { Company, OrganizationMembership, UserProfile } from '../types/ledgerflow';

interface ToastItem {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  organizations: OrganizationMembership[];
  activeOrg: OrganizationMembership | null;
  companies: Company[];
  activeCompanyId: number | null;
  loading: boolean;
  authBusy: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  setActiveOrgId: (orgId: number) => void;
  setActiveCompanyId: (companyId: number | null) => void;
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  toasts: ToastItem[];
  dismissToast: (id: number) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [organizations, setOrganizations] = useState<OrganizationMembership[]>([]);
  const [activeOrgIdState, setActiveOrgIdState] = useState<number | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadCompanies = useCallback(async (orgId: number) => {
    try {
      const data = await apiRequest<{ companies: Company[] }>(`/api/organizations/${orgId}/companies`);
      setCompanies(data.companies);
      setActiveCompanyId((prev) => {
        if (prev && data.companies.some((c) => c.id === prev)) return prev;
        return data.companies[0]?.id ?? null;
      });
    } catch {
      setCompanies([]);
      setActiveCompanyId(null);
    }
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (!auth?.currentUser) {
      setProfile(null);
      setOrganizations([]);
      setActiveOrgIdState(null);
      setCompanies([]);
      setActiveCompanyId(null);
      return;
    }
    try {
      const data = await apiRequest<{ user: UserProfile; organizations: OrganizationMembership[] }>('/api/me');
      setProfile(data.user);
      setOrganizations(data.organizations);
      const nextOrgId =
        activeOrgIdState && data.organizations.some((o) => o.organizationId === activeOrgIdState)
          ? activeOrgIdState
          : data.organizations[0]?.organizationId ?? null;
      setActiveOrgIdState(nextOrgId);
      if (nextOrgId) {
        await loadCompanies(nextOrgId);
      } else {
        setCompanies([]);
        setActiveCompanyId(null);
      }
    } catch (err) {
      console.error('Failed to refresh workspace:', err);
      notify(err instanceof Error ? err.message : 'Unable to sync workspace profile', 'error');
    }
  }, [activeOrgIdState, loadCompanies, notify]);

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        setLoading(true);
        await refreshWorkspace();
        setLoading(false);
      } else {
        setProfile(null);
        setOrganizations([]);
        setActiveOrgIdState(null);
        setCompanies([]);
        setActiveCompanyId(null);
        setLoading(false);
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setActiveOrgId = useCallback(
    (orgId: number) => {
      setActiveOrgIdState(orgId);
      void loadCompanies(orgId);
    },
    [loadCompanies]
  );

  const signInWithGoogle = useCallback(async () => {
    if (!auth) {
      notify(
        'Firebase Auth is not configured. Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, and VITE_FIREBASE_PROJECT_ID in environment secrets.',
        'error'
      );
      return;
    }
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
      notify('Signed in successfully', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled or failed';
      if (!msg.includes('popup-closed-by-user')) {
        notify(msg, 'error');
      }
    } finally {
      setAuthBusy(false);
    }
  }, [notify]);

  const signOut = useCallback(async () => {
    if (auth) {
      await fbSignOut(auth);
    }
    setProfile(null);
    setOrganizations([]);
    setActiveOrgIdState(null);
    setCompanies([]);
    setActiveCompanyId(null);
    notify('Signed out of LedgerFlow', 'info');
  }, [notify]);

  const activeOrg = organizations.find((o) => o.organizationId === activeOrgIdState) ?? null;

  return (
    <AuthContext.Provider
      value={{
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
        refreshWorkspace,
        setActiveOrgId,
        setActiveCompanyId,
        notify,
        toasts,
        dismissToast,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
