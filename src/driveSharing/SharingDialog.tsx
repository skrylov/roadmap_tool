import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { EditorIcon } from '../EditorIcon';
import { GoogleIcon } from './GoogleIcon';
import type { RoadmapSnapshot } from '../persistence';
import type { Publication } from './service';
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

export function OwnerSharingDialog({ controller, snapshot, onClose, preview }: {
  controller: ReturnType<typeof ownerSharing>; snapshot: RoadmapSnapshot; onClose: () => void;
  preview?: { sharedUrl: (publication: Publication) => string; manageFeedback: string };
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const { account, publication, pending, error, uncertain } = state;
  const needsConnection = !account && !publication;
  const [feedback, setFeedback] = useState('');
  const [clipboardError, setClipboardError] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const focusAfterConfirmation = useRef(false);
  const copyRequest = useRef(0);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => {
    copyRequest.current++;
    clearTimeout(copyTimer.current);
  }, []);
  useEffect(() => {
    if (!confirmDisconnect && focusAfterConfirmation.current) {
      focusAfterConfirmation.current = false;
      const target = disconnectButton.current;
      (target && !target.disabled ? target : primary.current)?.focus();
    }
  }, [confirmDisconnect]);
  const fragment = publication ? new URLSearchParams({ id: publication.fileId }) : undefined;
  if (publication?.resourcekey) fragment?.set('resourcekey', publication.resourcekey);
  const url = publication ? preview?.sharedUrl(publication) ?? `${location.origin}/shared/drive#${fragment}` : '';
  const manageUrl = publication ? `https://drive.google.com/file/d/${publication.fileId}/view` +
    (publication.resourcekey ? `?resourcekey=${publication.resourcekey}` : '') : '';
  async function copy() {
    const request = ++copyRequest.current;
    setFeedback('');
    setClipboardError('');
    clearTimeout(copyTimer.current);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(url);
      if (request !== copyRequest.current) return;
      setCopied(true);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      if (request === copyRequest.current) {
        setClipboardError("Couldn't copy the link. Select the shared link to copy it manually.");
      }
    }
  }
  return <><SharingDialog title="Share roadmap" onClose={onClose}>
    {publication ? <>
      <p className="sharing-success"><EditorIcon name="success" /><strong>Published to Google Drive</strong></p>
      <p className="sharing-secondary">Last published: {new Date(publication.publishedAt).toLocaleString()}<br />
        Published by: {publication.publisher.email}</p>
      <label className="sharing-link-label" htmlFor="sharing-url">Shared link</label>
      <div className="sharing-link">
        <input id="sharing-url" type="url" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
        <button type="button" className={copied ? 'sharing-copied' : undefined}
          aria-label="Copy shared link" title="Copy shared link" onClick={() => void copy()}>
          <EditorIcon name={copied ? 'success' : 'copy'} />
        </button>
      </div>
      <span className="sharing-announcement" role="status">{copied && 'Link copied.'}</span>
      {preview ? <button className="sharing-manage" type="button" onClick={() => {
        setClipboardError('');
        setFeedback(preview.manageFeedback);
      }}>
        <EditorIcon name="access" /> Manage access in Google Drive <EditorIcon name="external" />
      </button> : <a className="sharing-manage" href={manageUrl} target="_blank" rel="noopener noreferrer">
        <EditorIcon name="access" /> Manage access in Google Drive <EditorIcon name="external" />
      </a>}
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
    <div className="backup-status" role="status">{pending ?? (feedback ||
      (state.feedback && <span className="sharing-updated">{state.feedback}</span>))}</div>
    <div className="backup-dialog-actions">
      <button ref={primary} className="button-primary sharing-owner-primary" type="button"
        disabled={Boolean(pending || state.blocked || (uncertain && preview))}
        onClick={() => {
          setFeedback('');
          setClipboardError('');
          void controller.submit(snapshot);
        }}>
        {needsConnection && <GoogleIcon />}
        {pending ?? (publication ? 'Update published roadmap' : account ? 'Publish roadmap' : 'Connect Google Drive')}
      </button>
    </div>
    {publication && <button ref={disconnectButton} className="sharing-disconnect" type="button" disabled={Boolean(pending || uncertain)}
      onClick={() => setConfirmDisconnect(true)}>Disconnect published roadmap</button>}
    {needsConnection && <p className="sharing-secondary">Your editable roadmap remains stored in your browser.</p>}
  </SharingDialog>
  {confirmDisconnect && <DisconnectDialog pending={Boolean(pending)} onCancel={() => {
    focusAfterConfirmation.current = true;
    setConfirmDisconnect(false);
  }}
    onConfirm={async () => {
      if (await controller.disconnect()) {
        copyRequest.current++;
        clearTimeout(copyTimer.current);
        setCopied(false);
        setClipboardError('');
        setFeedback('');
      }
      focusAfterConfirmation.current = true;
      setConfirmDisconnect(false);
    }} />}
  </>;
}

function DisconnectDialog({ pending, onCancel, onConfirm }: {
  pending: boolean; onCancel: () => void; onConfirm: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);
  return <dialog ref={ref} className="backup-dialog sharing-dialog" aria-labelledby="disconnect-roadmap-title"
    aria-describedby="disconnect-roadmap-description"
    onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
    onCancel={(event) => { event.preventDefault(); if (!pending) onCancel(); }}>
    <h2 id="disconnect-roadmap-title">Disconnect published roadmap?</h2>
    <div id="disconnect-roadmap-description">
      <p>Your published roadmap will remain in Google Drive and its existing shared link will continue to work according to its sharing permissions.</p>
      <p>Your local roadmap will no longer be linked to that file. You can publish it as a new, independent roadmap.</p>
    </div>
    <div className="backup-dialog-actions">
      <button type="button" autoFocus disabled={pending} onClick={onCancel}>Cancel</button>
      <button type="button" className="button-primary" disabled={pending} onClick={() => void onConfirm()}>
        {pending ? 'Disconnecting…' : 'Disconnect'}
      </button>
    </div>
  </dialog>;
}
