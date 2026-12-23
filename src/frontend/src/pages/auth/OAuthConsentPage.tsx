import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/auth-context';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { oauthConsentApi } from '@/lib/api/endpoints';
import type { OAuthAuthorizationResponse, ProfileData } from '@/lib/api/types';
import { forgetPostLoginTarget } from '@/lib/post-login-redirect';

/** Host of a URL for display ("claude.ai"), or null if it doesn't parse. */
function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * What the MCP server's tools (backend `mcp_server/tools/`) can do, per kind of data, so the user
 * knows exactly what they allow. Adding or removing a tool means updating this list.
 */
const PERMISSIONS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Transactions', ['Read', 'Create', 'Edit', 'Delete']],
  ['Accounts', ['Read', 'Create', 'Edit', 'Delete (archived if it has transactions)']],
  ['Categories', ['Read', 'Create', 'Edit', 'Delete (archived if in use)']],
  ['Savings funds', ['Read', 'Create', 'Edit', 'Delete (archived if in use)']],
  ['Tags', ['Read', 'Create', 'Edit', 'Delete']],
  ['Recurring payments', ['Read', 'Create', 'Edit', 'Delete']],
  ['Budgets', ['Read', 'Create', 'Edit', 'Delete']],
  ['Merchants', ['Read', 'Rename or merge', 'Fill in from old notes']],
  ['Shared costs', ['Read', 'Split an expense', 'Add what you owe', 'Record or undo a payback']],
  ['Investments', ['Read', 'Add and edit holdings you typed in', 'Delete a typed-in holding', 'Set target shares']],
  ['Imports', ['Read', 'Import transactions', 'Undo an import']],
  ['Analytics and net worth', ['Read']],
  ['Your account', ['Read your email address']],
];

const PROVIDER_NAMES: Record<string, string> = { email: 'email', google: 'Google', github: 'GitHub' };

/** "Jan Novák (Google)", or the email when there's no name; the provider is the latest sign-in's. */
function signedInLabel(profile: ProfileData | null): string | null {
  if (!profile) return null;
  const name = profile.user_metadata?.full_name?.trim() || profile.email;
  if (!name) return null;
  const latest = [...(profile.identities ?? [])].sort((a, b) =>
    (b.last_sign_in_at ?? '').localeCompare(a.last_sign_in_at ?? ''),
  )[0]?.provider;
  const provider = latest ? (PROVIDER_NAMES[latest] ?? latest) : null;
  return provider ? `${name} (${provider})` : name;
}

/**
 * /oauth/consent: an app (e.g. Claude, connecting to the MCP server) asks for access to the
 * user's data. Supabase Auth sends the user here with `?authorization_id=…`; RequireAuth has
 * already made sure they're signed in. Approving or denying returns them to the app.
 *
 * Client names come from dynamic registration, so they're whatever the app claims to be. The
 * page therefore also shows where the user will be sent back to, which the app can't fake.
 */
export default function OAuthConsentPage() {
  const [searchParams] = useSearchParams();
  const authorizationId = searchParams.get('authorization_id');
  const { logout } = useAuth();
  const { profile } = useUser();

  const [details, setDetails] = useState<OAuthAuthorizationResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null);

  useEffect(() => {
    // Arrived (possibly via sign-in): the remembered return path has served its purpose.
    forgetPostLoginTarget();

    if (!authorizationId) {
      setError('This link is missing its connection request. Start connecting again from the app that sent you here.');
      return;
    }

    let cancelled = false;
    oauthConsentApi
      .getAuthorization(authorizationId)
      .then((response) => {
        if (cancelled) return;
        if (response.redirect_url) {
          // Approved before: Supabase doesn't ask again.
          window.location.replace(response.redirect_url);
          return;
        }
        setDetails(response);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, 'Could not load the connection request.'));
      });
    return () => {
      cancelled = true;
    };
  }, [authorizationId]);

  const answer = async (action: 'approve' | 'deny') => {
    if (!authorizationId) return;
    setSubmitting(action);
    setError(null);
    try {
      const { redirect_url } = await oauthConsentApi.answer(authorizationId, action);
      window.location.assign(redirect_url);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not save your answer. Please try again.'));
      setSubmitting(null);
    }
  };

  const clientName = details?.client_name || 'An application';
  const returnHost = hostOf(details?.redirect_uri ?? null);
  const signedIn = signedInLabel(profile);

  if (error && !details) {
    return (
      <AuthLayout title="Can't connect" subtitle="Something went wrong with this connection request.">
        <div role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      </AuthLayout>
    );
  }

  if (!details) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Loading" />
      </div>
    );
  }

  return (
    <AuthLayout title={`Connect ${clientName}?`} subtitle={`If you allow it, ${clientName} can:`} fitScreen>
      <div className="flex flex-col gap-5 lg:min-h-0 lg:flex-auto">
        {error && (
          <div role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* Only this list scrolls on desktop, so Allow / Deny stay on screen. */}
        <div
          tabIndex={0}
          aria-label={`What ${clientName} can do`}
          className="rounded-xl border border-border px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-0 lg:flex-auto lg:overflow-y-auto"
        >
          <ul className="text-[0.9375rem]">
            {PERMISSIONS.map(([kind, actions]) => (
              <li key={kind} className="border-b border-border py-2.5 last:border-b-0">
                <span className="font-medium">{kind}</span>
                <ul className="mt-0.5 list-disc pl-5 text-[0.8125rem] leading-relaxed text-muted-foreground">
                  {actions.map((action) => <li key={action}>{action}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </div>

        <dl className="space-y-1 text-sm text-muted-foreground">
          {signedIn && (
            <div>
              <dt className="inline">Signed in as </dt>
              <dd className="inline font-medium text-foreground">{signedIn}</dd>
            </div>
          )}
          {returnHost && (
            <div>
              <dt className="inline">You'll be sent back to </dt>
              <dd className="inline font-medium text-foreground">{returnHost}</dd>
            </div>
          )}
        </dl>

        <div className="flex flex-col gap-3 sm:flex-row-reverse">
          <Button className="w-full sm:flex-1" onClick={() => answer('approve')} disabled={submitting !== null}>
            {submitting === 'approve' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Allow
          </Button>
          <Button variant="outline" className="w-full sm:flex-1" onClick={() => answer('deny')} disabled={submitting !== null}>
            {submitting === 'deny' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Deny
          </Button>
        </div>

        <p className="text-center text-sm text-muted-foreground">
          Not your account?{' '}
          <button
            type="button"
            className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            // RequireAuth remembers this page on the way out, so signing in with the other
            // account comes back here.
            onClick={() => logout()}
          >
            Sign out
          </button>
        </p>
      </div>
    </AuthLayout>
  );
}
