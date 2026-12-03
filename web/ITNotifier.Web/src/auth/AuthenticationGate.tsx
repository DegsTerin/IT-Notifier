import { useEffect, useState, type ReactNode } from 'react';
import type { User } from 'oidc-client-ts';
import { isTauri } from '@tauri-apps/api/core';
import {
  completeSignInCallback,
  completeSignOutCallback,
  getOidcUser,
  getUserManager,
  isOidcConfigured,
  oidcConfigurationError,
  signIn,
  signOut,
} from './oidc';

type GateState = 'loading' | 'disabled' | 'authenticated' | 'signed-out' | 'error';

interface AuthenticationGateProps {
  children: ReactNode;
}

function getUserLabel(user: User | null): string {
  if (!user)
    return 'Authenticated session';

  const preferredUsername = user.profile.preferred_username;
  const email = user.profile.email;
  const subject = user.profile.sub;

  if (typeof preferredUsername === 'string')
    return preferredUsername;
  if (typeof email === 'string')
    return email;
  if (typeof subject === 'string')
    return subject;

  return 'Authenticated session';
}

export default function AuthenticationGate({ children }: AuthenticationGateProps) {
  const [state, setState] = useState<GateState>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (oidcConfigurationError) {
      setError(oidcConfigurationError);
      setState('error');
      return;
    }

    if (!isOidcConfigured) {
      setState('disabled');
      return;
    }

    const manager = getUserManager();
    if (!manager) {
      setError('The OpenID Connect client could not be initialised.');
      setState('error');
      return;
    }

    let active = true;
    let unlistenDeepLink: (() => void) | null = null;
    const processedDeepLinks = new Set<string>();

    const showCallbackError = (cause: unknown) => {
      if (!active)
        return;
      setError(cause instanceof Error
        ? cause.message
        : 'OpenID Connect callback could not be completed.');
      setState('error');
    };

    const processDesktopCallback = async (callbackUrl: string): Promise<boolean> => {
      if (processedDeepLinks.has(callbackUrl))
        return true;
      processedDeepLinks.add(callbackUrl);

      const callback = new URL(callbackUrl);
      if (callback.protocol !== 'it-notifier:' ||
          callback.hostname !== 'auth' ||
          callback.pathname !== '/callback')
        return false;

      if (callback.searchParams.has('code') || callback.searchParams.has('error')) {
        const callbackUser = await completeSignInCallback(callbackUrl);
        if (active) {
          setUser(callbackUser);
          setState(callbackUser && !callbackUser.expired ? 'authenticated' : 'signed-out');
        }
        return true;
      }

      if (callback.searchParams.has('state')) {
        await completeSignOutCallback(callbackUrl);
        if (active) {
          setUser(null);
          setState('signed-out');
        }
        return true;
      }

      return false;
    };

    const onTokenExpired = () => {
      if (!active)
        return;

      setUser(null);
      setState('signed-out');
    };

    manager.events.addAccessTokenExpired(onTokenExpired);

    const initialise = async () => {
      if (isTauri()) {
        const deepLink = await import('@tauri-apps/plugin-deep-link');
        unlistenDeepLink = await deepLink.onOpenUrl(urls => {
          for (const callbackUrl of urls)
            void processDesktopCallback(callbackUrl).catch(showCallbackError);
        });

        const startUrls = await deepLink.getCurrent();
        const callbackUrl = startUrls?.find(value =>
          value.startsWith('it-notifier://auth/callback'));
        if (callbackUrl && await processDesktopCallback(callbackUrl))
          return;
      }

      const url = new URL(window.location.href);
      const hasAuthorisationResponse = url.searchParams.has('code') ||
        url.searchParams.has('error');

      const currentUser = hasAuthorisationResponse
        ? await completeSignInCallback()
        : await getOidcUser();

      if (hasAuthorisationResponse) {
        const appBaseUrl = new URL(import.meta.env.BASE_URL, window.location.origin);
        window.history.replaceState({}, document.title, appBaseUrl.pathname);
      }

      if (!active)
        return;

      setUser(currentUser);
      setState(currentUser && !currentUser.expired ? 'authenticated' : 'signed-out');
    };

    void initialise().catch(showCallbackError);

    return () => {
      active = false;
      manager.events.removeAccessTokenExpired(onTokenExpired);
      unlistenDeepLink?.();
    };
  }, []);

  if (state === 'disabled')
    return <>{children}</>;

  if (state === 'authenticated') {
    return <div className="authenticated-app">
      <div className="auth-session-bar">
        <span>Signed in as <strong>{getUserLabel(user)}</strong></span>
        <button
          className="auth-session-button"
          type="button"
          onClick={() => void signOut().catch(cause => {
            setError(cause instanceof Error ? cause.message : 'Sign-out failed.');
            setState('error');
          })}
        >
          Sign out
        </button>
      </div>
      {children}
    </div>;
  }

  if (state === 'loading') {
    return <main className="auth-gate">
      <div className="auth-gate-card">
        <span className="auth-gate-mark">IT</span>
        <h1>IT-Notifier</h1>
        <p>Checking authentication session…</p>
      </div>
    </main>;
  }

  return <main className="auth-gate">
    <div className="auth-gate-card">
      <span className="auth-gate-mark">IT</span>
      <h1>IT-Notifier</h1>
      <p>{state === 'signed-out'
        ? 'Sign in to access infrastructure monitoring.'
        : 'Authentication could not be completed.'}</p>
      {error && <p className="auth-gate-error">{error}</p>}
      {isOidcConfigured && <button
        className="auth-gate-primary"
        type="button"
        onClick={() => void signIn().catch(cause => {
          setError(cause instanceof Error ? cause.message : 'Sign-in failed.');
          setState('error');
        })}
      >
        Sign in
      </button>}
    </div>
  </main>;
}
