import type { AuthFailure, Result } from './service';

const scope = 'https://www.googleapis.com/auth/drive.file';
type Token = { value: string; expiresAt: number };
type TokenResponse = { access_token?: string; expires_in?: string | number; scope?: string; error?: string };
type OAuth = {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (response: TokenResponse) => void;
    error_callback: (error: { type: string }) => void;
  }): { requestAccessToken(config: { prompt: string }): void };
};

function oauth() {
  return (window as Window & { google?: { accounts?: { oauth2?: OAuth } } }).google?.accounts?.oauth2;
}

export function googleAuthorization(clientId: string) {
  let loading = false;
  function prepare() {
    if (oauth() || loading) return;
    loading = true;
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    const finish = () => {
      clearTimeout(timeout);
      loading = false;
      if (!oauth()) script.remove();
    };
    const timeout = setTimeout(finish, 15_000);
    script.onload = finish;
    script.onerror = finish;
    document.head.append(script);
  }

  return {
    prepare,
    request(): Promise<Result<Token, AuthFailure>> {
      const gis = oauth();
      if (!gis) {
        prepare();
        return Promise.resolve({ ok: false, reason: 'auth-failed' });
      }
      // Start the popup synchronously within the click, before asynchronous work.
      return new Promise((resolve) => {
        const finish = (result: Result<Token, AuthFailure>) => {
          clearTimeout(timeout);
          resolve(result);
        };
        const timeout = setTimeout(() => finish({ ok: false, reason: 'auth-failed' }), 120_000);
        try {
          gis.initTokenClient({
            client_id: clientId,
            scope,
            include_granted_scopes: false,
            callback(response) {
              const seconds = Number(response.expires_in);
              if (!response.error && response.access_token && response.scope?.trim() === scope &&
                Number.isFinite(seconds) && seconds > 0) {
                finish({ ok: true, value: { value: response.access_token, expiresAt: Date.now() + seconds * 1000 } });
              } else {
                finish({ ok: false, reason: response.error === 'access_denied' ? 'cancelled' : 'auth-failed' });
              }
            },
            error_callback: ({ type }) => finish({ ok: false, reason: type === 'popup_closed' ? 'cancelled' : 'auth-failed' }),
          }).requestAccessToken({ prompt: 'select_account' });
        } catch {
          finish({ ok: false, reason: 'auth-failed' });
        }
      });
    },
  };
}

export type GoogleAuthorization = ReturnType<typeof googleAuthorization>;
