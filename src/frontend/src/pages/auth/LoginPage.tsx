import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { OAuthButtons } from '@/components/auth/OAuthButtons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/auth-context';
import { startOAuthSignIn } from '@/lib/oauth';
import { isNativeCancel } from '@/lib/native/budgetNative';
import { getErrorMessage } from '@/lib/api/client';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { postLoginTarget } from '@/lib/post-login-redirect';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isGitHubLoading, setIsGitHubLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isLongLoading, setIsLongLoading] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string; general?: string }>({});

  const { login, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const isOAuthLoading = isGitHubLoading || isGoogleLoading;

  useEffect(() => {
    if (isAuthenticated) {
      navigate(postLoginTarget(), { replace: true });
    }
  }, [isAuthenticated, navigate]);

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (isLoading) {
      timer = setTimeout(() => setIsLongLoading(true), 3000);
    } else {
      setIsLongLoading(false);
    }
    return () => clearTimeout(timer);
  }, [isLoading]);

  const validate = () => {
    const newErrors: typeof errors = {};
    if (!email) newErrors.email = 'Email is required';
    else if (!/\S+@\S+\.\S+/.test(email)) newErrors.email = 'Please enter a valid email';
    if (!password) newErrors.password = 'Password is required';
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setIsLoading(true);
    setErrors({});

    try {
      await login(email, password);
      navigate(postLoginTarget());
    } catch (error) {
      setErrors({ general: getErrorMessage(error, 'Invalid email or password. Please try again.') });
    } finally {
      setIsLoading(false);
    }
  };

  const handleGitHubLogin = async () => {
    setIsGitHubLoading(true);
    setErrors({});

    try {
      await startOAuthSignIn('github');
    } catch (error) {
      if (!isNativeCancel(error)) {
        setErrors({ general: getErrorMessage(error, 'Failed to connect to GitHub. Please try again.') });
      }
      setIsGitHubLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setIsGoogleLoading(true);
    setErrors({});

    try {
      await startOAuthSignIn('google');
    } catch (error) {
      if (!isNativeCancel(error)) {
        setErrors({ general: getErrorMessage(error, 'Failed to connect to Google. Please try again.') });
      }
      setIsGoogleLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {errors.general && (
          <div role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {errors.general}
          </div>
        )}

        <OAuthButtons
          verb="Continue"
          onGoogle={handleGoogleLogin}
          onGitHub={handleGitHubLogin}
          pending={isGoogleLoading ? 'google' : isGitHubLoading ? 'github' : null}
          disabled={isLoading || isOAuthLoading}
        />

        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            autoComplete="email"
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "email-error" : undefined}
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={isLoading || isOAuthLoading}
          />
          {errors.email && (
            <p id="email-error" role="alert" className="text-xs text-destructive">{errors.email}</p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/auth/forgot-password" className="text-xs text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              autoComplete="current-password"
              aria-invalid={!!errors.password}
              aria-describedby={errors.password ? "password-error" : undefined}
              type={showPassword ? 'text' : 'password'}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={cn(
                'pr-10',
              )}
              disabled={isLoading || isOAuthLoading}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {errors.password && (
            <p id="password-error" role="alert" className="text-xs text-destructive">{errors.password}</p>
          )}
        </div>

        <Button
          type="submit"
          className="h-[3.375rem] px-[2.125rem] text-[1.0625rem] max-sm:w-full"
          disabled={isLoading || isOAuthLoading}
        >
          {isLoading ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Signing in...
            </>
          ) : (
            'Sign in'
          )}
        </Button>

        {isLongLoading && (
          <p className="text-xs text-muted-foreground max-sm:text-center animate-pulse">
            Still connecting. This can take a few seconds.
          </p>
        )}

        <p className="text-muted-foreground max-sm:text-center">
          New here?{' '}
          <Link to="/auth/register" className="font-semibold text-foreground underline decoration-foreground/40 underline-offset-4 hover:decoration-foreground">
            Create account
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
