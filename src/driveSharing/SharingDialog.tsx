import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { EditorIcon } from '../EditorIcon';
import { GoogleIcon } from './GoogleIcon';
import type { RoadmapSnapshot } from '../persistence';
import { mockSharedUrl } from './mock';
import type { ownerSharing } from './owner';
import './sharing.css';

export function SharingDialog({ title, children, onClose }: {
  title: string; children: ReactNode; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);
  return <dialog ref={ref} className="backup-dialog sharing-dialog" aria-label={title}
    onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="sharing-dialog-header">
      <h2>{title}</h2>
      <button type="button" aria-label="Close" autoFocus onClick={onClose}><EditorIcon name="close" /></button>
    </header>
    {children}
  </dialog>;
}

export function OwnerSharingDialog({ controller, snapshot, onClose }: {
  controller: ReturnType<typeof ownerSharing>; snapshot: RoadmapSnapshot; onClose: () => void;
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const { account, publication, pending, error, uncertain } = state;
  const needsConnection = !account && !publication;
  const [feedback, setFeedback] = useState('');
  const [clipboardError, setClipboardError] = useState('');
  const url = publication ? mockSharedUrl(location.origin, publication.fileId) : '';
  async function copy() {
    setFeedback('');
    setClipboardError('');
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('Link copied.');
    } catch {
      setClipboardError("Couldn't copy the link. Select the shared link to copy it manually.");
    }
  }
  return <SharingDialog title="Share roadmap" onClose={onClose}>
    {publication ? <>
      <p className="sharing-success"><EditorIcon name="success" /><strong>Published to Google Drive</strong></p>
      <p className="sharing-secondary">Last published: {new Date(publication.publishedAt).toLocaleString()}<br />
        Published by: {publication.publisher.email}</p>
      <label className="sharing-link-label" htmlFor="sharing-url">Shared link</label>
      <div className="sharing-link">
        <input id="sharing-url" type="url" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
        <button type="button" aria-label="Copy shared link" title="Copy shared link" onClick={() => void copy()}>
          <EditorIcon name="copy" />
        </button>
      </div>
      <button className="sharing-manage" type="button" onClick={() => {
        setClipboardError('');
        setFeedback('Manage access is simulated in this development preview.');
      }}>
        <EditorIcon name="access" /> Manage access in Google Drive <EditorIcon name="external" />
      </button>
      <hr className="sharing-divider" />
      <p className="sharing-secondary">Changes to your local roadmap are not published automatically.</p>
    </> : account ? <>
      <p className="sharing-success"><EditorIcon name="success" /><strong>Google Drive connected</strong></p>
      <p className="sharing-secondary">Connected as: {account.email}</p>
      <p>Publish a read-only copy of your current roadmap. You can manage access after publishing.</p>
      <section className="sharing-private">
        <EditorIcon name="lock" />
        <div><strong>Private by default</strong><p>Only you can access the published roadmap until you change its sharing permissions.</p></div>
      </section>
    </> : <p>Publish a read-only copy of your roadmap to Google Drive and share it with others. You control who can access it.</p>}
    {(error || clipboardError) && <p className="editor-error" role="alert">{error ?? clipboardError}</p>}
    <div className="backup-status" role="status">{pending ?? (feedback || state.feedback)}</div>
    <div className="backup-dialog-actions">
      <button className="button-primary sharing-owner-primary" type="button" disabled={Boolean(pending || uncertain)}
        onClick={() => {
          setFeedback('');
          setClipboardError('');
          void controller.submit(snapshot);
        }}>
        {needsConnection && <GoogleIcon />}
        {pending ?? (publication ? 'Update published roadmap' : account ? 'Publish roadmap' : 'Connect Google Drive')}
      </button>
    </div>
    {needsConnection && <p className="sharing-secondary">Your editable roadmap remains stored in your browser.</p>}
  </SharingDialog>;
}
