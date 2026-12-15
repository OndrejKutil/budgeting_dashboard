import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/auth-context';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { oauthConsentApi } from '@/lib/api/endpoints';
import type { OAuthAuthorizationResponse } from '@/lib/api/types';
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
 * What the MCP server's tools return (backend `mcp_server/tools/`), shown so the user knows
 * exactly what they're sharing. Adding or removing a tool means updating this list.
 */
const READABLE_DATA: ReadonlyArray<readonly [string, string]> = [
  ['Your account', 'email address'],
  ['Transactions', 'dates, amounts, notes, and their category, account, fund and tags'],
  ['Accounts', 'names, types, currencies, groups and balances'],
  ['Categories', 'names and types'],
  ['Tags', 'names'],
  ['Savings funds', 'targets and progress'],
  ['Recurring payments', 'amounts, how often, next date'],
  ['Budgets', 'monthly plans compared with actual spending'],
  ['Analytics', 'monthly and yearly overviews'],
  ['Net worth', 'history over time, including investments'],
];

/** What the import and setup tools (backend `mcp_server/tools/imports.py`, `setup.py`) can write. */
const WRITABLE_DATA: ReadonlyArray<readonly [string, string]> = [
  ['Import transactions', 'after showing you what it will add, as one import you can undo'],
  ['Create accounts and categories', 'the ones you agree to'],
  ['Undo its imports', 'when you ask it to'],
];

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
    <AuthLayout title={`Connect ${clientName}?`} subtitle="It is asking for access to your budgeting data.">
      <div className="space-y-6">
        {error && (
          <div role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <div className="space-y-3 text-[0.9375rem]">
          <p className="font-medium">If you allow it, {clientName} can read:</p>
          <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
            {READABLE_DATA.map(([name, detail]) => (
              <li key={name}>
                <span className="font-medium text-foreground">{name}</span>: {detail}
              </li>
            ))}
          </ul>
          <p className="pt-2 font-medium">And it can:</p>
          <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
            {WRITABLE_DATA.map(([name, detail]) => (
              <li key={name}>
                <span className="font-medium text-foreground">{name}</span>: {detail}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            It can't edit or delete anything else. Your imports are listed under Profile → Import → Your imports.
          </p>
        </div>

        <dl className="space-y-1 border-t pt-4 text-sm text-muted-foreground">
          {profile?.email && (
            <div>
              <dt className="inline">Signed in as </dt>
              <dd className="inline font-medium text-foreground">{profile.email}</dd>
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
