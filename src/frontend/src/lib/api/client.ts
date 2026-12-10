/**
 * API Client Core
 * Contains the base HTTP client, token management, and error handling.
 * API endpoint functions have been moved to ./endpoints/
 */

import type { RefreshResponse, ApiResponse } from './types/responses';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';
const API_KEY = import.meta.env.VITE_API_KEY || '';

// Token storage keys
const ACCESS_TOKEN_KEY = 'finance_access_token';
const REFRESH_TOKEN_KEY = 'finance_refresh_token';
const USER_ID_KEY = 'finance_user_id';
const TOKEN_REFRESH_BUFFER_MS = 60 * 1000;

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;

    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(window.atob(padded));
  } catch {
    return null;
  }
}

function getTokenExpirationMs(token: string): number | null {
  const payload = decodeJwtPayload(token);
  const exp = payload?.exp;

  return typeof exp === 'number' ? exp * 1000 : null;
}

// ============================================
// Token Management
// ============================================
export const tokenManager = {
  getAccessToken: () => localStorage.getItem(ACCESS_TOKEN_KEY),
  getRefreshToken: () => localStorage.getItem(REFRESH_TOKEN_KEY),
  getUserId: () => localStorage.getItem(USER_ID_KEY),
  shouldRefreshAccessToken: (bufferMs = TOKEN_REFRESH_BUFFER_MS) => {
    const accessToken = localStorage.getItem(ACCESS_TOKEN_KEY);
    if (!accessToken) return !!localStorage.getItem(REFRESH_TOKEN_KEY);

    const expiresAt = getTokenExpirationMs(accessToken);
    return expiresAt !== null && expiresAt - Date.now() <= bufferMs;
  },

  setTokens: (accessToken: string, refreshToken: string, userId?: string) => {
    localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    if (userId) localStorage.setItem(USER_ID_KEY, userId);
    // A live session again — re-arm the expiry notification for next time.
    sessionExpiryAnnounced = false;
  },

  clearTokens: () => {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(USER_ID_KEY);
  },

  isAuthenticated: () => !!localStorage.getItem(ACCESS_TOKEN_KEY),
};

// ============================================
// Session Expiry Notification
// ============================================

/**
 * Dispatched when the session is dead and cannot be recovered — refresh failed, or there was
 * nothing left to refresh with. `AuthProvider` listens for it and tears down auth state.
 *
 * A DOM event rather than a registered callback so this module stays free of React imports and
 * any number of listeners can react.
 */
export const SESSION_EXPIRED_EVENT = 'finance:session-expired';

/**
 * Guards against a burst of failing requests firing the event (and its toast) repeatedly.
 * Reset whenever tokens are stored again, i.e. on the next successful login or refresh.
 */
let sessionExpiryAnnounced = false;

function announceSessionExpired(): void {
  if (sessionExpiryAnnounced) return;
  sessionExpiryAnnounced = true;

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
}

// ============================================
// Error Types
// ============================================
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: unknown,
    public errorId?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class TokenExpiredError extends ApiError {
  constructor() {
    super('Token expired', 498, 'Token expired');
    this.name = 'TokenExpiredError';
  }
}

/**
 * Turns any error caught from `apiClient`/`request()` into copy safe to show a user.
 *
 * The backend guarantees `detail` is a human-readable string for every response it controls
 * (business errors, validation, rate limiting, unexpected 500s), so that's used verbatim when
 * present. A 500 additionally carries an `errorId` — surfaced so a user can quote it back and
 * the matching backend log line can be found without an error-tracking service. Anything that
 * isn't an `ApiError` (network down, `fetch` itself throwing) falls back to a generic
 * connectivity message rather than `fallback`, since `fallback` is usually action-specific
 * ("Failed to save transaction") and would misleadingly imply the server rejected the request.
 */
export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const base = typeof err.detail === 'string' ? err.detail : fallback;
    return err.status >= 500 && err.errorId ? `${base} (ref: ${err.errorId})` : base;
  }

  if (err instanceof TypeError) {
    return 'Could not reach the server. Check your connection and try again.';
  }

  return fallback;
}

// ============================================
// Token Refresh
// ============================================
let refreshPromise: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
  const refreshToken = tokenManager.getRefreshToken();
  if (!refreshToken) return false;

  // If a refresh is already in progress, return the existing promise
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/refresh/`, {
        method: 'POST',
        headers: {
          'X-API-KEY': API_KEY,
          'X-Refresh-Token': refreshToken,
        },
      });

      if (!response.ok) {
        // Multi-tab resilience:
        // If the request failed (e.g., 500 "Already Used"), check if another tab has already refreshed it.
        const cloneRefreshToken = tokenManager.getRefreshToken();
        if (cloneRefreshToken && cloneRefreshToken !== refreshToken) {
          // Token changed while we were waiting? Success!
          return true;
        }

        tokenManager.clearTokens();
        announceSessionExpired();
        return false;
      }

      const data: RefreshResponse = await response.json();
      tokenManager.setTokens(
        data.data.access_token,
        data.data.refresh_token,
        data.data.user_id
      );
      return true;
    } catch (error) {
      // Network error or other crash
      // Check if token changed anyway (race condition success)
      const cloneRefreshToken = tokenManager.getRefreshToken();
      if (cloneRefreshToken && cloneRefreshToken !== refreshToken) {
        return true;
      }

      tokenManager.clearTokens();
      announceSessionExpired();
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function ensureFreshAccessToken(): Promise<boolean> {
  if (!tokenManager.getAccessToken() && !tokenManager.getRefreshToken()) {
    return false;
  }

  if (!tokenManager.shouldRefreshAccessToken()) {
    return true;
  }

  return refreshAccessToken();
}

// ============================================
// Main Request Function
// ============================================
async function request<T>(
  endpoint: string,
  options: RequestInit = {},
  retryOnExpired = true
): Promise<ApiResponse<T>> {
  if (retryOnExpired && tokenManager.shouldRefreshAccessToken()) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) {
      // Covers the case where there was no refresh token to begin with; the refresh-failure
      // paths announce for themselves, and the announcement is idempotent.
      announceSessionExpired();
      throw new TokenExpiredError();
    }
  }

  const accessToken = tokenManager.getAccessToken();

  // A FormData body must set its own Content-Type: only the browser knows the multipart
  // boundary it generated, and overriding it makes the request unparseable server-side.
  const isFormData = options.body instanceof FormData;

  const headers: HeadersInit = {
    'X-API-KEY': API_KEY,
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...options.headers,
  };

  if (accessToken) {
    (headers as Record<string, string>)['Authorization'] = `Bearer ${accessToken}`;
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  // Handle token expiration
  if (response.status === 498 && retryOnExpired) {
    const latestAccessToken = tokenManager.getAccessToken();
    if (latestAccessToken && latestAccessToken !== accessToken) {
      return request<T>(endpoint, options, false);
    }

    const refreshed: boolean = await refreshAccessToken();
    if (refreshed) {
      return request<T>(endpoint, options, false);
    }
    announceSessionExpired();
    throw new TokenExpiredError();
  }

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ detail: 'Unknown error' }));
    const message = typeof errorData.detail === 'string' ? errorData.detail : 'Request failed';
    throw new ApiError(message, response.status, errorData.detail, errorData.error_id ?? undefined);
  }

  const data = await response.json();
  return { data, status: response.status };
}

// ============================================
// API Client Methods
// ============================================
export const apiClient = {
  // Booleans are allowed because query flags are a normal thing to send (`include_inactive`);
  // String(true) -> "true", which is exactly what FastAPI parses back into a bool.
  get: <T>(endpoint: string, params?: Record<string, string | number | boolean | undefined>) => {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) searchParams.append(key, String(value));
      });
    }
    const queryString = searchParams.toString();
    const url = queryString ? `${endpoint}?${queryString}` : endpoint;
    return request<T>(url, { method: 'GET' });
  },

  post: <T>(endpoint: string, body?: unknown) =>
    request<T>(endpoint, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    }),

  /**
   * Multipart POST for file uploads. Goes through `request()` rather than a raw `fetch` so
   * uploads keep the 498 refresh-and-retry path — a large upload is exactly the request most
   * likely to straddle a token expiry.
   */
  postForm: <T>(endpoint: string, body: FormData) =>
    request<T>(endpoint, { method: 'POST', body }),

  put: <T>(endpoint: string, body?: unknown) =>
    request<T>(endpoint, {
      method: 'PUT',
      body: body ? JSON.stringify(body) : undefined,
    }),

  patch: <T>(endpoint: string, body?: unknown) =>
    request<T>(endpoint, {
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    }),

  /** `keepalive` lets the request finish after the page is closed (deferred deletes on pagehide). */
  delete: <T>(endpoint: string, options: { keepalive?: boolean } = {}) =>
    request<T>(endpoint, { method: 'DELETE', keepalive: options.keepalive }),
};

