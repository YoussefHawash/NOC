import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Activity, Loader2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Separator } from '@/components/ui/separator';
import { Icon } from '@/components/icon';
import { api, ApiRequestError, startSsoLogin } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const SSO_ERRORS: Record<string, string> = {
  invalid_state: 'The sign-in attempt expired or was tampered with. Please try again.',
  exchange_failed: 'Microsoft rejected the sign-in. Check the app registration and client secret.',
  access_denied: 'Sign-in was cancelled.',
};

export function LoginPage() {
  const { user, session, isLoading, refresh } = useAuth();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ssoError = params.get('error');
  const ssoConfigured = session?.ssoConfigured ?? false;
  const localEnabled = session?.localLoginEnabled ?? false;

  if (!isLoading && user) return <Navigate to="/" replace />;

  async function handleLocalLogin(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.localLogin(email, password);
      await refresh();
      window.location.href = '/';
    } catch (err) {
      setError(
        err instanceof ApiRequestError ? err.message : 'Could not reach the server. Is the API running?',
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Activity className="size-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">NOC Portal</h1>
            <p className="text-sm text-muted-foreground">Network operations for every branch</p>
          </div>
        </div>

        {ssoError ? (
          <Alert variant="destructive">
            <TriangleAlert className="size-4" />
            <AlertTitle>Sign-in failed</AlertTitle>
            <AlertDescription>{SSO_ERRORS[ssoError] ?? `Provider error: ${ssoError}`}</AlertDescription>
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sign in</CardTitle>
            <CardDescription>Use your organization account to continue.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button
              className="w-full"
              variant="outline"
              onClick={() => startSsoLogin()}
              disabled={!ssoConfigured}
            >
              <Icon name="Microsoft" className="size-4" />
              Sign in with Microsoft
            </Button>

            {!ssoConfigured ? (
              <p className="text-xs text-muted-foreground">
                Microsoft SSO is not configured yet. Set <code className="font-mono">AZURE_TENANT_ID</code>,{' '}
                <code className="font-mono">AZURE_CLIENT_ID</code> and{' '}
                <code className="font-mono">AZURE_CLIENT_SECRET</code>, then restart the API.
              </p>
            ) : null}

            {localEnabled ? (
              <>
                <div className="relative">
                  <Separator />
                  <span className="absolute inset-0 -top-2 mx-auto w-fit bg-card px-2 text-xs text-muted-foreground">
                    or
                  </span>
                </div>

                <form onSubmit={handleLocalLogin} className="space-y-3">
                  <div className="space-y-2">
                    <Label htmlFor="email">Administrator email</Label>
                    <Input
                      id="email"
                      type="email"
                      autoComplete="username"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@localhost"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="password">Password</Label>
                    <Input
                      id="password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>

                  {error ? <p className="text-sm text-destructive">{error}</p> : null}

                  <Button type="submit" className="w-full" disabled={submitting}>
                    {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
                    Sign in
                  </Button>
                </form>

                <p className="text-xs text-muted-foreground">
                  Local administrator access is a fallback for setup. Disable it once Microsoft SSO is
                  verified.
                </p>
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
