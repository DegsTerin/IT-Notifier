import {
  UserManager,
  WebStorageStateStore,
  type User,
} from 'oidc-client-ts';
import { isTauri } from '@tauri-apps/api/core';

function getDesktopSetting(key: string, fallback: string | undefined): string {
  if (isTauri()) {
    try {
      const value = window.localStorage.getItem(`itnotifier.${key}`)?.trim();
      if (value)
        return value;
    } catch {
      // Fall back to build-time configuration if local storage is unavailable.
    }
  }

  return (fallback ?? '').trim();
}

const authority = getDesktopSetting('oidcAuthority', import.meta.env.VITE_OIDC_AUTHORITY);
const clientId = getDesktopSetting('oidcClientId', import.meta.env.VITE_OIDC_CLIENT_ID);
const configuredScope = getDesktopSetting('oidcScope', import.meta.env.VITE_OIDC_SCOPE);
const scope = configuredScope || 'openid profile email';

let oidcConfigurationError: string | null =
  Boolean(authority) !== Boolean(clientId)
    ? 'Configure both the OIDC issuer and public client ID, or leave both empty.'
    : null;

if (authority && !oidcConfigurationError) {
  try {
    const issuer = new URL(authority);
    if (issuer.protocol !== 'https:' || issuer.username || issuer.password)
      oidcConfigurationError = 'The OIDC issuer must use HTTPS and must not contain credentials.';
  } catch {
    oidcConfigurationError = 'The OIDC issuer must be an absolute HTTPS URL.';
  }
}

export { oidcConfigurationError };

export const isOidcConfigured = Boolean(authority && clientId) && !oidcConfigurationError;

let userManager: UserManager | null = null;

if (isOidcConfigured) {
  const appBaseUrl = new URL(import.meta.env.BASE_URL, window.location.origin);
  const defaultCallbackUri = import.meta.env.MODE === 'tauri'
    ? 'it-notifier://auth/callback'
    : appBaseUrl.toString();
  const redirectUri = (import.meta.env.VITE_OIDC_REDIRECT_URI ?? '').trim() || defaultCallbackUri;
  const postLogoutRedirectUri = (import.meta.env.VITE_OIDC_POST_LOGOUT_REDIRECT_URI ?? '').trim() || defaultCallbackUri;

  userManager = new UserManager({
    authority,
    client_id: clientId,
    response_type: 'code',
    scope,
    redirect_uri: redirectUri,
    post_logout_redirect_uri: postLogoutRedirectUri,
    loadUserInfo: false,
    monitorSession: false,
    automaticSilentRenew: false,
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
  });
}

export function getUserManager(): UserManager | null {
  return userManager;
}

export async function getOidcUser(): Promise<User | null> {
  if (!userManager)
    return null;

  return userManager.getUser();
}

export async function getAccessToken(): Promise<string | null> {
  const user = await getOidcUser();
  if (!user || user.expired)
    return null;

  return user.access_token;
}

export async function signIn(): Promise<void> {
  if (!userManager)
    throw new Error('OpenID Connect is not configured.');

  await userManager.signinRedirect();
}

export async function signOut(): Promise<void> {
  if (!userManager)
    throw new Error('OpenID Connect is not configured.');

  await userManager.signoutRedirect();
}

export async function completeSignInCallback(callbackUrl?: string): Promise<User> {
  if (!userManager)
    throw new Error('OpenID Connect is not configured.');

  return userManager.signinRedirectCallback(callbackUrl);
}

export async function completeSignOutCallback(callbackUrl?: string): Promise<void> {
  if (!userManager)
    throw new Error('OpenID Connect is not configured.');

  await userManager.signoutRedirectCallback(callbackUrl);
}
