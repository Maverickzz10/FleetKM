import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, KeyRound, QrCode, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';
import {
  bootstrapAdminSchema,
  loginSchema,
  type BootstrapAdminInput,
  type LoginInput,
} from '../shared/schemas/auth';
import { PWAInstallButton } from './shared/PWAStatusBar';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Label } from './ui/label';

interface AuthViewProps {
  pendingQrDeepLink?: boolean;
  onAuthenticated: (role: 'ADMIN' | 'DRIVER') => void;
}

export function AuthView({ pendingQrDeepLink = false, onAuthenticated }: AuthViewProps) {
  const { needsAdminSetup, isCheckingSetup, login, bootstrapAdmin, loginWithGoogle } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const loginForm = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: '', password: '' },
  });

  const setupForm = useForm<BootstrapAdminInput>({
    resolver: zodResolver(bootstrapAdminSchema),
    defaultValues: { username: '', name: '', password: '' },
  });

  const handleLogin = loginForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const user = await login(values);
      onAuthenticated(user.role);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Unable to sign in right now.');
    }
  });

  const handleBootstrapAdmin = setupForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const user = await bootstrapAdmin(values);
      onAuthenticated(user.role);
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : 'Unable to complete initial admin setup.'
      );
    }
  });

  const handleGoogleSignIn = async () => {
    setServerError(null);
    setGoogleBusy(true);
    try {
      const user = await loginWithGoogle();
      onAuthenticated(user.role);
    } catch (err) {
      setServerError(
        err instanceof ApiError
          ? err.message
          : 'Google sign-in could not be matched to an active account.'
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between px-4 py-8 sm:px-6">
      <header className="w-full max-w-md mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-lg font-bold tracking-tight text-slate-900">FleetKM</span>
          <span className="text-xs font-medium text-slate-500">Asia/Kolkata</span>
        </div>
        <PWAInstallButton compact />
      </header>

      <main className="w-full max-w-md mx-auto my-8 space-y-4">
        {pendingQrDeepLink && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
          >
            <QrCode className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>Vehicle QR code scanned — sign in to open that vehicle.</span>
          </div>
        )}
        {isCheckingSetup ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-slate-600">
              Checking fleet workspace status...
            </CardContent>
          </Card>
        ) : needsAdminSetup ? (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2 text-slate-900">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                <CardTitle>Initial Administrator Setup</CardTitle>
              </div>
              <CardDescription>
                Create the first owner administrator account. Public sign-up remains disabled for all
                other users.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {serverError && (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
                  <span>{serverError}</span>
                </div>
              )}

              <form onSubmit={handleBootstrapAdmin} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                  <Label htmlFor="setup-name">Full Name</Label>
                  <Input
                    id="setup-name"
                    autoComplete="name"
                    placeholder="e.g. Rajesh Patel"
                    {...setupForm.register('name')}
                  />
                  {setupForm.formState.errors.name && (
                    <p className="text-xs text-red-600">
                      {setupForm.formState.errors.name.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="setup-username">Username or Phone Number</Label>
                  <Input
                    id="setup-username"
                    autoComplete="username"
                    placeholder="e.g. rajesh or 9876543210"
                    {...setupForm.register('username')}
                  />
                  {setupForm.formState.errors.username && (
                    <p className="text-xs text-red-600">
                      {setupForm.formState.errors.username.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="setup-password">Password</Label>
                  <Input
                    id="setup-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Minimum 8 characters"
                    {...setupForm.register('password')}
                  />
                  {setupForm.formState.errors.password && (
                    <p className="text-xs text-red-600">
                      {setupForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={setupForm.formState.isSubmitting}
                >
                  {setupForm.formState.isSubmitting
                    ? 'Creating Administrator...'
                    : 'Create Administrator Account'}
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2 text-slate-900">
                <KeyRound className="w-5 h-5 text-slate-700 shrink-0" />
                <CardTitle>Sign in to FleetKM</CardTitle>
              </div>
              <CardDescription>
                Use the username or phone number issued by your fleet administrator.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {serverError && (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
                  <span>{serverError}</span>
                </div>
              )}

              <form onSubmit={handleLogin} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                  <Label htmlFor="login-username">Username or Phone</Label>
                  <Input
                    id="login-username"
                    autoComplete="username"
                    placeholder="Username or phone number"
                    {...loginForm.register('username')}
                  />
                  {loginForm.formState.errors.username && (
                    <p className="text-xs text-red-600">
                      {loginForm.formState.errors.username.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="login-password">Password</Label>
                  <Input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter password"
                    {...loginForm.register('password')}
                  />
                  {loginForm.formState.errors.password && (
                    <p className="text-xs text-red-600">
                      {loginForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={loginForm.formState.isSubmitting}
                >
                  {loginForm.formState.isSubmitting ? 'Signing in...' : 'Sign In'}
                </Button>
              </form>

              <div className="mt-5 pt-5 border-t border-slate-100">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={handleGoogleSignIn}
                  disabled={googleBusy}
                >
                  {googleBusy ? 'Verifying Google account...' : 'Sign in with Google (Linked Accounts)'}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </main>

      <footer className="w-full max-w-md mx-auto text-center text-xs text-slate-500">
        Accounts are provisioned by your administrator. Public sign-up is disabled.
      </footer>
    </div>
  );
}
