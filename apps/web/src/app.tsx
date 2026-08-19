import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell } from '@/components/layout/app-shell';
import { ProtectedRoute } from '@/components/protected-route';
import { AuthProvider } from '@/lib/auth';
import { LoginPage } from '@/pages/login';
import { DashboardPage } from '@/pages/dashboard';
import { BranchesPage } from '@/pages/branches';
import { DiagnosticsPage } from '@/pages/diagnostics';
import { TunnelWatchdogPage } from '@/pages/tunnel-watchdog';
import { SnmpMonitoringPage } from '@/pages/snmp';
import { SnmpDevicePage } from '@/pages/snmp/device';
import { SettingsPage } from '@/pages/settings';
import { FeaturePlaceholder } from '@/pages/feature-placeholder';
import { NotFoundPage } from '@/pages/not-found';
import { UcmPage } from '@/pages/ucm';
import { ExtensionsPage } from '@/pages/extensions';
import { VoiceQualityPage } from '@/pages/voice-quality';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // The sidebar and settings are cheap; refetching on focus keeps a long-lived
      // NOC tab honest without hammering the API.
      refetchOnWindowFocus: true,
      retry: 1,
      staleTime: 30_000,
    },
  },
});

/**
 * Routes mirror the `nav.path` values in the shared feature registry.
 * When you add a feature with a nav entry, add its route here — everything else
 * (sidebar, settings, permissions) is already derived from the manifest.
 */
export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
        <TooltipProvider delayDuration={200}>
          <BrowserRouter>
            <AuthProvider>
              <Routes>
                <Route path="/login" element={<LoginPage />} />

                <Route
                  element={
                    <ProtectedRoute>
                      <AppShell />
                    </ProtectedRoute>
                  }
                >
                  <Route index element={<DashboardPage />} />
                  <Route path="/alerts" element={<FeaturePlaceholder featureId="alerts" />} />
                  <Route
                    path="/diagnostics"
                    element={
                      <ProtectedRoute role="operator">
                        <DiagnosticsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/branches" element={<BranchesPage />} />
                  <Route path="/tunnel-watchdog" element={<TunnelWatchdogPage />} />
                  <Route path="/ucm" element={<UcmPage />} />
                  <Route path="/extensions" element={<ExtensionsPage />} />
                  <Route path="/voice-quality" element={<VoiceQualityPage />} />
                  <Route path="/snmp" element={<SnmpMonitoringPage />} />
                  <Route path="/snmp/:deviceId" element={<SnmpDevicePage />} />
                  <Route path="/topology" element={<FeaturePlaceholder featureId="topology" />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/index.html" element={<Navigate to="/" replace />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
            </AuthProvider>
          </BrowserRouter>
          <Toaster position="bottom-right" richColors closeButton />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
