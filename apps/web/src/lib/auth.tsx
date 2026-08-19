import { createContext, use, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hasRole, type AuthUser, type Role, type SessionInfo } from '@noc/shared';
import { api } from './api';

interface AuthContextValue {
  session: SessionInfo | undefined;
  user: AuthUser | null;
  isLoading: boolean;
  /** True when the current user meets or exceeds the given role. */
  can: (role: Role) => boolean;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['session'],
    queryFn: api.session,
    // A session can expire while a tab sits open; re-check when it regains focus.
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 60_000,
  });

  const user = data?.user ?? null;

  const value: AuthContextValue = {
    session: data,
    user,
    isLoading,
    can: (role) => (user ? hasRole(user.role, role) : false),
    logout: async () => {
      const { logoutUrl } = await api.logout();
      queryClient.clear();
      window.location.href = logoutUrl;
    },
    refresh: async () => {
      await queryClient.invalidateQueries({ queryKey: ['session'] });
    },
  };

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
