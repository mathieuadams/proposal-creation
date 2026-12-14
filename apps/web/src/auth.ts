import { getConfig } from './config';

/** OAuth 2.0 authorization code + PKCE against the Cognito hosted UI (federated to Entra ID when enabled). */

interface Tokens {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  expiresAt: number;
}

const TOKENS = 'proposal.tokens';
const VERIFIER = 'proposal.pkce';
const RETURN_TO = 'proposal.returnTo';

const store = {
  get(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return memory.get(key) ?? null;
    }
  },
  set(key: string, value: string) {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      memory.set(key, value);
    }
  },
  remove(key: string) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      memory.delete(key);
    }
  },
};
const memory = new Map<string, string>();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  arr.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function redirectUri(): string {
  return getConfig().appUrl;
}

export async function login(identityProvider?: string): Promise<void> {
  const c = getConfig();
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  store.set(VERIFIER, JSON.stringify({ verifier, state }));
  store.set(RETURN_TO, location.pathname + location.search);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: c.userPoolClientId,
    redirect_uri: redirectUri(),
    scope: 'openid email profile',
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
  });
  if (identityProvider) params.set('identity_provider', identityProvider);
  location.assign(`${c.cognitoDomain}/oauth2/authorize?${params}`);
}

export function logout(): void {
  const c = getConfig();
  store.remove(TOKENS);
  location.assign(`${c.cognitoDomain}/logout?client_id=${c.userPoolClientId}&logout_uri=${encodeURIComponent(redirectUri())}`);
}

async function tokenRequest(body: URLSearchParams): Promise<Tokens> {
  const c = getConfig();
  const res = await fetch(`${c.cognitoDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error(`Sign-in failed (${res.status})`);
  const j = (await res.json()) as { access_token: string; id_token: string; refresh_token?: string; expires_in: number };
  return { accessToken: j.access_token, idToken: j.id_token, refreshToken: j.refresh_token, expiresAt: Date.now() + j.expires_in * 1000 };
}

/** Completes the redirect from Cognito. Returns the path to go back to, or null when this is not a callback. */
export async function handleCallback(): Promise<string | null> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  if (!code) return null;
  const saved = JSON.parse(store.get(VERIFIER) ?? '{}') as { verifier?: string; state?: string };
  store.remove(VERIFIER);
  if (!saved.verifier || saved.state !== url.searchParams.get('state')) throw new Error('Sign-in state mismatch; please try again.');
  const tokens = await tokenRequest(
    new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: getConfig().userPoolClientId,
      code,
      redirect_uri: redirectUri(),
      code_verifier: saved.verifier,
    }),
  );
  store.set(TOKENS, JSON.stringify(tokens));
  const back = store.get(RETURN_TO) ?? '/';
  store.remove(RETURN_TO);
  history.replaceState(null, '', back);
  return back;
}

let refreshing: Promise<Tokens | null> | null = null;

/** ID token for API calls: it carries the user's email and groups. */
export async function getAccessToken(): Promise<string | null> {
  const raw = store.get(TOKENS);
  if (!raw) return null;
  const t = JSON.parse(raw) as Tokens;
  if (t.expiresAt - Date.now() > 60_000) return t.idToken;
  if (!t.refreshToken) return null;
  refreshing ??= tokenRequest(
    new URLSearchParams({ grant_type: 'refresh_token', client_id: getConfig().userPoolClientId, refresh_token: t.refreshToken }),
  )
    .then((n) => {
      const merged = { ...n, refreshToken: n.refreshToken ?? t.refreshToken };
      store.set(TOKENS, JSON.stringify(merged));
      return merged;
    })
    .catch(() => {
      store.remove(TOKENS);
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return (await refreshing)?.idToken ?? null;
}

export function isSignedIn(): boolean {
  return Boolean(store.get(TOKENS));
}
