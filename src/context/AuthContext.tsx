import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { apiRequest, type ClientUser } from '../lib/api';
import { firebaseAuth, googleAuthProvider } from '../lib/firebase';
import type { BootstrapAdminInput, LoginInput } from '../shared/schemas/auth';

interface AuthResponse {
  token: string;
  user: ClientUser;
}

interface AuthContextValue {
  user: ClientUser | null;
  token: string | null;
  needsAdminSetup: boolean;
  isCheckingSetup: boolean;
  refreshBootstrapStatus: () => Promise<void>;
  login: (input: LoginInput) => Promise<ClientUser>;
  bootstrapAdmin: (input: BootstrapAdminInput) => Promise<ClientUser>;
  loginWithGoogle: () => Promise<ClientUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Keep session token strictly in React memory (never localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<ClientUser | null>(null);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [isCheckingSetup, setIsCheckingSetup] = useState(true);

  const refreshBootstrapStatus = useCallback(async () => {
    setIsCheckingSetup(true);
    try {
      const status = await apiRequest<{ needsAdminSetup: boolean }>('/api/auth/bootstrap-status');
      setNeedsAdminSetup(status.needsAdminSetup);
    } catch {
      setNeedsAdminSetup(false);
    } finally {
      setIsCheckingSetup(false);
    }
  }, []);

  useEffect(() => {
    void refreshBootstrapStatus();
  }, [refreshBootstrapStatus]);

  const login = useCallback(async (input: LoginInput): Promise<ClientUser> => {
    const res = await apiRequest<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: input,
    });
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const bootstrapAdmin = useCallback(async (input: BootstrapAdminInput): Promise<ClientUser> => {
    const res = await apiRequest<AuthResponse>('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: input,
    });
    setToken(res.token);
    setUser(res.user);
    setNeedsAdminSetup(false);
    return res.user;
  }, []);

  const loginWithGoogle = useCallback(async (): Promise<ClientUser> => {
    const credential = await signInWithPopup(firebaseAuth, googleAuthProvider);
    const idToken = await credential.user.getIdToken();
    const res = await apiRequest<AuthResponse>('/api/auth/firebase', {
      method: 'POST',
      body: { idToken },
    });
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    const activeToken = token;
    setToken(null);
    setUser(null);
    if (activeToken) {
      try {
        await apiRequest('/api/auth/logout', {
          method: 'POST',
          token: activeToken,
        });
      } catch {
        // Ignore network failure during local session clear
      }
    }
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        needsAdminSetup,
        isCheckingSetup,
        refreshBootstrapStatus,
        login,
        bootstrapAdmin,
        loginWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
