import { useEffect, useRef, useState } from 'react';
import { EditorIcon } from '../EditorIcon';
import type { RoadmapSnapshot } from '../persistence';
import type { recipientSharing, RecipientState } from './recipient';
import { SharingDialog } from './SharingDialog';

export function RecipientSharing({ controller, onOpen, onUnavailable }: {
  controller: ReturnType<typeof recipientSharing>;
  onOpen: (initial: RoadmapSnapshot) => void;
  onUnavailable: () => void;
}) {
  const [state, setState] = useState<RecipientState>();
  const [pending, setPending] = useState('');
  const [picker, setPicker] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    void controller.start().then((next) => { if (active) setState(next); });
    return () => { active = false; };
  }, [controller]);
  useEffect(() => {
    if (state?.screen === 'roadmap') onOpen(state.initial);
    else if (state?.screen === 'invalid') onUnavailable();
    else if (state) heading.current?.focus();
  }, [state, onOpen, onUnavailable]);

  async function act(label: string, action: () => Promise<RecipientState | undefined>) {
    setPending(label);
    try {
      const next = await action();
      if (next) setState(next);
    } finally {
      setPending('');
    }
  }
  function finishSelection(selection: 'select' | 'cancel') {
    setPicker(false);
    requestAnimationFrame(() => selectButton.current?.focus());
    void act(selection === 'select' ? 'Opening roadmap…' : 'Cancelling selection…', () => controller.select(selection));
  }

  if (!state || state.screen === 'roadmap' || state.screen === 'invalid') {
    return <main className="shared-roadmap-state">
      <div className="shared-roadmap-spinner" role="status" aria-label="Loading shared roadmap" />
    </main>;
  }
  const { screen, feedback } = state;
  const authenticate = screen === 'authenticate';
  const needsSelection = screen === 'picker';
  return <main className="shared-roadmap-state sharing-recipient">
    <div>
      {authenticate && <EditorIcon name="lock" />}
      <h1 ref={heading} tabIndex={-1}>{authenticate ? 'Open shared roadmap' : needsSelection ? 'Select shared roadmap'
        : screen === 'network' ? "Couldn't load shared roadmap" : "Couldn't open roadmap"}</h1>
      <p>{authenticate ? 'This roadmap may require Google Drive access. Connect your Google account to continue.'
        : needsSelection ? 'Google requires you to select this roadmap before lastrm can open it.'
        : screen === 'network' ? 'Could not reach Google Drive. Check your connection and try again.'
        : "Check that you're using the correct Google account and that the roadmap owner has granted you access."}</p>
      {feedback && <p role="status">{feedback}</p>}
      {pending && <p className="backup-status" role="status">{pending}</p>}
      {needsSelection ? <button ref={selectButton} type="button" className="button-primary" disabled={Boolean(pending)}
        onClick={() => setPicker(true)}>Select roadmap</button>
        : <button type="button" className="button-primary" disabled={Boolean(pending)}
          onClick={() => void act('Connecting…', controller.connect)}>
          {authenticate ? 'Continue with Google' : 'Try another Google account'}
        </button>}
    </div>
    {picker && <SharingDialog title="Development mock Picker" onClose={() => finishSelection('cancel')}>
      <p>Select the shared roadmap to simulate granting lastrm access to this file.</p>
      <div className="backup-dialog-actions">
        <button type="button" onClick={() => finishSelection('cancel')}>Cancel</button>
        <button type="button" className="button-primary" onClick={() => finishSelection('select')}>Select roadmap</button>
      </div>
    </SharingDialog>}
  </main>;
}
