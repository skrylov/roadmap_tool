import { useEffect, useRef, useState, type RefObject } from 'react';
import { EditorIcon } from '../EditorIcon';
import { GoogleIcon } from './GoogleIcon';
import type { RoadmapSnapshot } from '../persistence';
import type { recipientSharing, RecipientState } from './recipient';
import { SharingDialog } from './SharingDialog';

declare const __DRIVE_SHARING_DEV__: boolean;

export function RecipientActions({ screen, disabled, mockPicker, selectButton, onSelect, onRetry, onConnect }: {
  screen: Exclude<RecipientState['screen'], 'roadmap' | 'invalid'>;
  disabled: boolean;
  mockPicker?: boolean;
  selectButton?: RefObject<HTMLButtonElement | null>;
  onSelect: () => void;
  onRetry: () => void;
  onConnect: () => void;
}) {
  if (screen === 'picker') return <>
    <button ref={selectButton} type="button" className="button-primary" disabled={disabled} onClick={onSelect}>Select roadmap</button>
    {!mockPicker && <button type="button" disabled={disabled} onClick={onConnect}>Try another Google account</button>}
  </>;
  if (screen === 'authenticate') return <button type="button" className="button-primary sharing-google-button"
    disabled={disabled} onClick={onConnect}><GoogleIcon />Continue with Google</button>;
  if (screen === 'denied') return <button type="button" className="button-primary"
    disabled={disabled} onClick={onConnect}>Try another Google account</button>;
  return <button type="button" className="button-primary" disabled={disabled} onClick={onRetry}>Try again</button>;
}

export function RecipientSharing({ controller, onOpen, onUnavailable, mockPicker: devPicker }: {
  controller: ReturnType<typeof recipientSharing>;
  onOpen: (initial: RoadmapSnapshot) => void;
  onUnavailable: () => void;
  mockPicker?: boolean;
}) {
  const mockPicker = __DRIVE_SHARING_DEV__ && devPicker;
  const [state, setState] = useState<RecipientState>();
  const [pending, setPending] = useState('');
  const [picker, setPicker] = useState(false);
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    void controller.start().then((next) => { if (active) setState(next); });
    return () => { active = false; };
  }, [controller]);
  useEffect(() => {
    if (pending) return;
    if (state?.screen === 'roadmap') onOpen(state.initial);
    else if (state?.screen === 'invalid') onUnavailable();
    else if (state?.screen === 'picker' && (state.cancelled || state.feedback)) selectButton.current?.focus();
    else if (state) heading.current?.focus();
  }, [state, pending, onOpen, onUnavailable]);

  async function act(label: string, action: () => Promise<RecipientState | undefined>) {
    if (submitting.current) return;
    submitting.current = true;
    setPending(label);
    try {
      const next = await action();
      if (next) setState(next);
    } finally {
      submitting.current = false;
      setPending('');
    }
  }
  function finishSelection(selection: 'select' | 'cancel') {
    setPicker(false);
    void act(selection === 'select' ? 'Opening roadmap…' : 'Cancelling selection…', () => controller.select(selection));
  }

  if (!state || state.screen === 'roadmap' || state.screen === 'invalid') {
    return <main className="shared-roadmap-state">
      <div className="shared-roadmap-spinner" role="status" aria-label="Loading shared roadmap" />
    </main>;
  }
  const { screen } = state;
  const authenticate = screen === 'authenticate';
  const needsSelection = screen === 'picker';
  const networkError = screen === 'network';
  const serviceError = screen === 'service';
  const retryable = networkError || serviceError;
  const feedback = authenticate ? state.feedback
    : needsSelection ? state.feedback ?? (state.cancelled ? 'Roadmap selection cancelled.' : undefined) : undefined;
  return <main className="shared-roadmap-state sharing-recipient">
    <div>
      {authenticate && <EditorIcon name="lock" />}
      <h1 ref={heading} tabIndex={-1}>{authenticate ? 'Open shared roadmap' : needsSelection ? 'Select shared roadmap'
        : retryable ? "Couldn't load shared roadmap" : "Couldn't open roadmap"}</h1>
      <p>{authenticate ? 'This roadmap may require Google Drive access. Connect your Google account to continue.'
        : needsSelection ? 'Google requires you to select this roadmap before lastrm can open it.'
        : networkError ? 'Could not reach Google Drive. Check your connection and try again.'
        : serviceError ? 'Google Drive could not complete the request. Try again.'
        : screen === 'unavailable' ? 'Check that the roadmap still exists and try again.'
        : "Check that you're using the correct Google account and that the roadmap owner has granted you access."}</p>
      {feedback && <p role="status">{feedback}</p>}
      {pending && <p className="backup-status" role="status">{pending}</p>}
      <RecipientActions screen={screen} disabled={Boolean(pending)} mockPicker={mockPicker} selectButton={selectButton}
        onSelect={() => mockPicker ? setPicker(true) : finishSelection('select')}
        onRetry={() => void act('Retrying…', controller.retry)}
        onConnect={() => void act('Connecting…', controller.connect)} />
    </div>
    {__DRIVE_SHARING_DEV__ && picker && <SharingDialog title="Development mock Picker" onClose={() => finishSelection('cancel')}>
      <p>Select the shared roadmap to simulate granting lastrm access to this file.</p>
      <div className="backup-dialog-actions">
        <button type="button" onClick={() => finishSelection('cancel')}>Cancel</button>
        <button type="button" className="button-primary" onClick={() => finishSelection('select')}>Select roadmap</button>
      </div>
    </SharingDialog>}
  </main>;
}
