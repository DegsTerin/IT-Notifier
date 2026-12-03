import {
  UserManager,
  WebStorageStateStore,
  type User,
} from 'oidc-client-ts';

const authority = (import.meta.env.VITE_OIDC_AUTHORITY ?? '').trim();
const clientId = (import.meta.env.VITE_OIDC_CLIENT_ID ?? '').trim();
const configuredScope = (import.meta.env.VITE_OIDC_SCOPE ?? '').trim();
const scope = configuredScope || 'openid profile email';

export const oidcConfigurationError =
  Boolean(authority) !== Boolean(clientId)
    ? 'VITE_OIDC_AUTHORITY and VITE_OIDC_CLIENT_ID must be configured together.'
    : null;

export const isOidcConfigured = Boolean(authority && clientId) && !oidcConfigurationError;

let userManager: UserManager | null = null;

if (isOidcConfigured) {
  const appBaseUrl = new URL(import.meta.env.BASE_URL, window.location.origin);

  userManager = new UserManager({
    authority,
    client_id: clientId,
    response_type: 'code',
    scope,
    redirect_uri: appBaseUrl.toString(),
    post_logout_redirect_uri: appBaseUrl.toString(),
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

export async function completeSignInCallback(): Promise<User> {
  if (!userManager)
    throw new Error('OpenID Connect is not configured.');

  return userManager.signinRedirectCallback();
}
