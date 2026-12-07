import type { PickerFailure } from './recipient';
import type { DriveOwnerConfig } from './realSharing';
import type { Result } from './service';

type Picker = { setVisible(visible: boolean): void; dispose(): void };
type PickerResponse = { action?: string; docs?: { id?: string }[] };
type DocsView = {
  setMode(mode: string): DocsView;
  setIncludeFolders(include: boolean): DocsView;
  setFileIds(ids: string): DocsView;
};
type PickerBuilder = {
  addView(view: DocsView): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setOrigin(origin: string): PickerBuilder;
  setMaxItems(max: number): PickerBuilder;
  setCallback(callback: (data: PickerResponse) => void): PickerBuilder;
  build(): Picker;
};
type PickerApi = {
  DocsView: new (id: string) => DocsView;
  DocsViewMode: { LIST: string };
  ViewId: { DOCS: string };
  Action: { PICKED: string; CANCEL: string; ERROR: string };
  PickerBuilder: new () => PickerBuilder;
};

function googleWindow() {
  return window as Window & {
    google?: { picker?: PickerApi };
    gapi?: { load(name: string, options: { callback(): void; onerror(): void }): void };
  };
}

let loading: Promise<PickerApi> | undefined;
function readyPicker() {
  const api = googleWindow().google?.picker;
  if (typeof api?.DocsView === 'function' && typeof api.PickerBuilder === 'function' &&
    typeof api.DocsViewMode?.LIST === 'string' && typeof api.ViewId?.DOCS === 'string' &&
    typeof api.Action?.PICKED === 'string' && typeof api.Action.CANCEL === 'string' &&
    typeof api.Action.ERROR === 'string') return api;
}

function loadPicker() {
  if (loading) return loading;
  const ready = readyPicker();
  if (ready) return Promise.resolve(ready);
  return loading = new Promise<PickerApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('Picker unavailable'));
    };
    const timeout = setTimeout(fail, 15_000);
    const load = () => {
      try {
        googleWindow().gapi?.load('picker', {
          callback() {
            const api = readyPicker();
            if (!api) return fail();
            clearTimeout(timeout);
            resolve(api);
          },
          onerror: fail,
        });
      } catch {
        fail();
      }
    };
    if (googleWindow().gapi) load();
    else {
      script.src = 'https://apis.google.com/js/api.js';
      script.async = true;
      script.onload = load;
      script.onerror = fail;
      document.head.append(script);
    }
  }).finally(() => { loading = undefined; });
}

export async function selectGoogleFile(
  config: DriveOwnerConfig, id: string, token: { value: string; expiresAt: number }, signal: AbortSignal,
): Promise<Result<void, PickerFailure>> {
  try {
    signal.throwIfAborted();
    const api = await loadPicker();
    signal.throwIfAborted();
    if (Date.now() >= token.expiresAt) return { ok: false, reason: 'expired' };
    return await new Promise((resolve) => {
      let picker: Picker | undefined;
      let settled = false;
      const finish = (result: Result<void, PickerFailure>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        try {
          picker?.setVisible(false);
        } catch {
          // Still dispose if the SDK has already hidden the dialog.
        }
        try { picker?.dispose(); } catch { /* The SDK may already have disposed it. */ }
        resolve(result);
      };
      const cancel = () => finish({ ok: false, reason: 'cancelled' });
      const timeout = setTimeout(
        () => finish({ ok: false, reason: 'expired' }),
        Math.max(0, token.expiresAt - Date.now()),
      );
      // The SDK load callback is the readiness signal. The dialog callback
      // reports outcomes, so a slow dialog can stay open until token expiry.
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const view = new api.DocsView(api.ViewId.DOCS)
          .setMode(api.DocsViewMode.LIST)
          .setIncludeFolders(false)
          .setFileIds(id);
        picker = new api.PickerBuilder()
          .setDeveloperKey(config.pickerKey)
          .setAppId(config.projectNumber)
          .setOAuthToken(token.value)
          .setOrigin(location.origin)
          .setMaxItems(1)
          .addView(view)
          .setCallback((data) => {
            if (data.action === api.Action.CANCEL) return cancel();
            if (data.action && data.action === api.Action.ERROR) return finish({ ok: false, reason: 'picker-failed' });
            if (data.action !== api.Action.PICKED) return;
            finish(Array.isArray(data.docs) && data.docs.length === 1 && data.docs[0]?.id === id
              ? { ok: true, value: undefined } : { ok: false, reason: 'denied' });
          })
          .build();
        picker.setVisible(true);
      } catch {
        finish({ ok: false, reason: 'picker-failed' });
      }
    });
  } catch {
    return { ok: false, reason: signal.aborted ? 'cancelled' : 'picker-failed' };
  }
}
