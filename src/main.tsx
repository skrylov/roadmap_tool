import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Marker } from './MarkerEditor';
import { ItemEditor } from './ItemEditor';
import { makeDraft, type ItemDraft, type ItemValues } from './itemDraft';
import type { RoadmapItem } from './prototypeItems';
import { Board, type BoardMode } from './Board';
import { RoadmapTimeline } from './RoadmapTimeline';
import { reorderItem } from './reorder';
import { defaultRoadmapName, roadmapNameLimit, WorkspaceReplacedError, writeWarning, type RoadmapSnapshot } from './persistence';
import { whenEditable, type RoadmapAccess } from './roadmapAccess';
import { initializeRoadmap, type RoadmapStartup } from './roadmapStartup';
import { loadSharedRoadmap, sharedRoadmapId } from './sharedRoadmap';
import { DriveAccessError, DriveDataError, DriveNetworkError, DriveServiceError, driveProvider, driveReferenceFromFragment } from './driveProvider';
import { driveSharingMode } from './driveSharing/flags';
import { downloadBackup } from './backup';
import { EditorIcon } from './EditorIcon';
import type { DriveOwnerConfig } from './driveSharing/realSharing';
import { RestoreBackupDialog } from './RestoreBackupDialog';
import './style.css';

type Editor = { id?: string; draft: ItemDraft; original: ItemDraft; another: boolean; session: number };
type Request = { action: 'close' | 'delete' } | { action: 'open'; id?: string };

function normalizeOrder(items: RoadmapItem[]) {
  const counts = { Now: 0, Next: 0, Later: 0 };
  return items.map((item) => {
    const order = counts[item.category]++;
    return item.order === order ? item : { ...item, order };
  });
}

type DevSharing = typeof import('./driveSharing/devSharing');
declare const __DRIVE_SHARING_DEV__: boolean;
declare const __DRIVE_OWNER_CONFIG__: DriveOwnerConfig | null;
type OwnerUI = Pick<typeof import('./driveSharing/realSharing'), 'OwnerSharingDialog'> & {
  createOwner: (revision: string) => ReturnType<DevSharing['createOwner']>;
  persistent?: boolean;
};

function App({ access, startup, sharing }: { access: RoadmapAccess; startup: RoadmapStartup; sharing?: OwnerUI }) {
  const editable = access === 'editable';
  const { persist } = startup;
  const [view, setView] = useState(startup.initial.view);
  const [roadmapName, setRoadmapName] = useState(startup.initial.name ?? defaultRoadmapName);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const [boardMode, setBoardMode] = useState<BoardMode>(startup.initial.boardMode);
  const [items, setItems] = useState(startup.initial.items);
  const [markers, setMarkers] = useState<Marker[]>(startup.initial.markers);
  const [includeWeekends, setIncludeWeekends] = useState(startup.initial.includeWeekends);
  const [storageWarning, setStorageWarning] = useState(startup.warning);
  const workspaceRevision = useRef(startup.revision ?? '');
  const lastScheduledSave = useRef(startup.snapshot);
  const moreOptions = useRef<HTMLDetailsElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const [backupFile, setBackupFile] = useState<File>();
  const [backupStatus, setBackupStatus] = useState('');
  const [timelineRevision, setTimelineRevision] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareOwner, setShareOwner] = useState(() => sharing?.createOwner(workspaceRevision.current));

  const updateItems = useCallback((update: SetStateAction<RoadmapItem[]>) => {
    whenEditable(access, () => setItems(update));
  }, [access]);

  function updateMarkers(update: SetStateAction<Marker[]>) {
    whenEditable(access, () => setMarkers(update));
  }

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const menu = moreOptions.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, []);

  useEffect(() => {
    if (!editable || !persist) return;
    const previous = lastScheduledSave.current;
    if (!previous && startup.warning) return;
    if (previous?.items === items && previous.markers === markers && previous.includeWeekends === includeWeekends &&
      previous.boardMode === boardMode && previous.view === view && (previous.name ?? defaultRoadmapName) === roadmapName) return;

    const snapshot = { name: roadmapName, items, markers, includeWeekends, boardMode, view };
    lastScheduledSave.current = snapshot;
    void persist(snapshot, workspaceRevision.current).then(
      () => {
        if (lastScheduledSave.current === snapshot) setStorageWarning(undefined);
      },
      (error: unknown) => {
        if (lastScheduledSave.current === snapshot) {
          setStorageWarning(error instanceof WorkspaceReplacedError
            ? 'The roadmap was restored in another tab. Export any unsaved changes before reloading.'
            : writeWarning);
        }
      },
    );
  }, [editable, persist, items, markers, includeWeekends, boardMode, view, roadmapName, startup.warning]);

  function finishRename(saveName: boolean, restoreFocus = false) {
    const name = nameDraft?.trim();
    if (editable && saveName && name) setRoadmapName(name);
    setNameDraft(null);
    if (restoreFocus) requestAnimationFrame(() => renameButton.current?.focus());
  }

  const [editor, setEditor] = useState<Editor | null>(null);
  const [confirmation, setConfirmation] = useState<Request | null>(null);

  function open(id?: string) {
    const item = items.find((entry) => entry.id === id);
    if ((id || !editable) && !item) return;
    const draft = makeDraft(item);
    setEditor((current) => ({ id, draft, original: draft, another: false, session: (current?.session ?? 0) + 1 }));
  }

  function apply(request: Request) {
    if (request.action === 'open') open(request.id);
    else {
      if (request.action === 'delete') {
        updateItems((current) => normalizeOrder(current.filter((item) => item.id !== editor?.id)));
      }
      setEditor(null);
    }
  }

  function request(action: Request) {
    if (!editable && (action.action === 'delete' || (action.action === 'open' && !action.id))) return;
    if (action.action === 'open' && editor && action.id === editor.id) return;
    if (action.action === 'delete' || (editor && JSON.stringify(editor.draft) !== JSON.stringify(editor.original))) {
      setConfirmation(action);
    } else {
      apply(action);
    }
  }

  useEffect(() => {
    if (!editor || confirmation) return;
    function escape(event: KeyboardEvent) {
      // Drag handlers use Escape too. Let them finish their gesture first.
      if (event.key === 'Escape' && !event.defaultPrevented &&
        !document.querySelector('[data-dragging], .roadmap-drag-ghost, .roadmap-body-dragging')) {
        event.preventDefault();
        request({ action: 'close' });
      }
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  });

  function save(values: ItemValues) {
    if (!editable || !editor) return;
    const id = editor.id ?? crypto.randomUUID();
    updateItems((current) => {
      const previous = current.find((item) => item.id === id);
      const updated = { ...previous, ...values, id, order: previous?.order ?? 0 };
      const sameCategory = previous?.category === values.category;
      return normalizeOrder(sameCategory
        ? current.map((item) => item.id === id ? updated : item)
        : [...current.filter((item) => item.id !== id), updated]);
    });
    if (editor.id || !editor.another) setEditor(null);
    else {
      const draft = makeDraft(undefined, values.category);
      setEditor({ ...editor, draft, original: draft, session: editor.session + 1 });
    }
  }

  const selectedItemId = editor?.id;
  const editItem = (id: string) => request({ action: 'open', id });

  function closeMoreOptions() {
    if (!moreOptions.current) return;
    moreOptions.current.open = false;
    moreOptions.current.querySelector('summary')?.focus();
  }

  function exportBackup() {
    downloadBackup({ name: roadmapName, items, markers, includeWeekends, boardMode, view });
  }

  function closeRestore() {
    setBackupFile(undefined);
    requestAnimationFrame(closeMoreOptions);
  }

  async function restoreBackup(snapshot: RoadmapSnapshot) {
    if (!editable || !persist) return false;
    try {
      workspaceRevision.current = await persist(snapshot, workspaceRevision.current, true);
    } catch {
      return false;
    }
    if (sharing?.persistent) setShareOwner(sharing.createOwner(workspaceRevision.current));
    lastScheduledSave.current = snapshot;
    setRoadmapName(snapshot.name ?? defaultRoadmapName);
    setItems(snapshot.items);
    setMarkers(snapshot.markers);
    setIncludeWeekends(snapshot.includeWeekends);
    setBoardMode(snapshot.boardMode);
    setView(snapshot.view);
    setNameDraft(null);
    setConfirmation(null);
    setEditor(null);
    // Drop any transient Timeline state associated with the previous roadmap.
    setTimelineRevision((revision) => revision + 1);
    setStorageWarning(undefined);
    setBackupStatus('Backup restored.');
    closeRestore();
    return true;
  }

  return (
    <main className="roadmap-app" data-view={view} data-read-only={!editable || undefined}>
      <header className="app-header">
        <div className="app-identity">
          <span className="app-brand">last_rm</span>
          <span className="app-breadcrumb-divider" aria-hidden="true">/</span>
          <h1 className="roadmap-name">
            {!editable ? <span title={roadmapName}>{roadmapName}</span> : nameDraft === null ? (
              <button ref={renameButton} type="button" title={roadmapName} aria-label={`Rename roadmap: ${roadmapName}`}
                onClick={() => setNameDraft(roadmapName)}>{roadmapName}</button>
            ) : (
              <input aria-label="Roadmap name" value={nameDraft} maxLength={roadmapNameLimit}
                autoFocus onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setNameDraft(event.currentTarget.value)}
                onBlur={() => finishRename(true)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
                  event.preventDefault();
                  event.stopPropagation();
                  finishRename(event.key === 'Enter', true);
                }} />
            )}
          </h1>
        </div>
        {!editable && <span className="roadmap-access-label">Read-only</span>}
        {editable && <details ref={moreOptions} className="workspace-disclosure" onKeyDown={(event) => {
          if (event.key !== 'Escape' || !event.currentTarget.open) return;
          event.preventDefault();
          closeMoreOptions();
        }}>
          <summary className="header-more-options" aria-label="More options" title="More options">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <circle cx="3" cy="8" r="1.3" />
              <circle cx="8" cy="8" r="1.3" />
              <circle cx="13" cy="8" r="1.3" />
            </svg>
          </summary>
          <div className="workspace-popover">
            {sharing && <button className="workspace-menu-toggle" type="button" onClick={() => {
              closeMoreOptions();
              setShareOpen(true);
            }}>Share <EditorIcon name="share" /></button>}
            <button className="workspace-menu-toggle" type="button" aria-pressed={includeWeekends}
              onClick={() => whenEditable(access, () => setIncludeWeekends((enabled) => !enabled))}>
              Count weekends toward duration
              {includeWeekends && (
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="m3.5 8.5 3 3 6-7" />
                </svg>
              )}
            </button>
            <button className="workspace-menu-toggle" type="button" onClick={() => {
              closeMoreOptions();
              exportBackup();
            }}>Export backup</button>
            <button className="workspace-menu-toggle" type="button" onClick={() => {
              closeMoreOptions();
              backupInput.current?.click();
            }}>Restore backup</button>
          </div>
        </details>}
        {editable && <button className="button-primary header-add-item" type="button" onClick={() => request({ action: 'open' })}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M3 8h10M8 3v10" />
          </svg>
          Add item
        </button>}
      </header>
      {editable && <input type="file" ref={backupInput} accept=".json,application/json" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) {
          setBackupStatus('');
          setBackupFile(file);
        }
      }} />}
      <div className="backup-status" role="status">{backupStatus}</div>
      {storageWarning && <p className="editor-error" role="alert">{storageWarning}</p>}
      <div className="view-tabs" role="group" aria-label="Roadmap view">
        {(['Timeline', 'Board'] as const).map((name) => (
          <button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>
        ))}
      </div>
      <RoadmapTimeline key={timelineRevision} active={view === 'Timeline'} roadmapItems={items} editable={editable}
        setRoadmapItems={updateItems} includeWeekends={includeWeekends} onEdit={editItem} selectedItemId={selectedItemId}
        markers={markers} onSaveMarker={(marker) => updateMarkers((current) => current.some(({ id }) => id === marker.id)
          ? current.map((entry) => entry.id === marker.id ? marker : entry) : [...current, marker])}
        onDeleteMarker={(id) => updateMarkers((current) => current.filter((marker) => marker.id !== id))} />
      {view === 'Board' && (
        <div className="board-view">
          <Board editable={editable} mode={boardMode} onModeChange={setBoardMode} items={items} onEdit={editItem}
            selectedItemId={selectedItemId} onReorder={(id, destination) => updateItems((current) => reorderItem(current, id, destination))} />
        </div>
      )}
      <footer className="app-footer">
        <span>© 2026 <a href="https://skrylov.com" target="_blank" rel="noopener noreferrer">Sergey Krylov</a></span>
        <nav className="app-footer-legal" aria-label="Legal">
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
        </nav>
        <a href="https://github.com/skrylov/roadmap_tool" aria-label="Roadmap Tool on GitHub">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.39v-1.49c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.82 1.23.82.71 1.22 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.65-.89-3.65-3.96 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.13 0 0 .67-.22 2.2.82A7.7 7.7 0 0 1 8 3.82c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.11.16 1.93.08 2.13.51.56.82 1.28.82 2.15 0 3.08-1.88 3.75-3.67 3.95.29.25.54.74.54 1.49v2.21c0 .22.15.47.55.39A8 8 0 0 0 8 0Z" />
          </svg>
          GitHub
        </a>
      </footer>
      {backupFile && <RestoreBackupDialog file={backupFile} onCancel={closeRestore}
        onExport={exportBackup} onRestore={restoreBackup} />}
      {sharing && shareOwner && shareOpen && <sharing.OwnerSharingDialog controller={shareOwner}
        snapshot={{ name: roadmapName, items, markers, includeWeekends, boardMode, view }}
        onClose={() => {
          setShareOpen(false);
          requestAnimationFrame(closeMoreOptions);
        }} />}
      {editor && (
        <ItemEditor draft={editor.draft} session={editor.session} editing={Boolean(editor.id)} readOnly={!editable}
          another={editor.another} includeWeekends={includeWeekends}
          onChange={(draft) => setEditor({ ...editor, draft })}
          onAnother={(another) => setEditor({ ...editor, another })}
          onSave={save} onCancel={() => request({ action: 'close' })}
          onDelete={() => request({ action: 'delete' })}
          confirmation={confirmation ? (confirmation.action === 'delete' ? 'delete' : 'discard') : null}
          onConfirm={() => {
            if (confirmation) apply(confirmation);
            setConfirmation(null);
          }}
          onKeepEditing={() => setConfirmation(null)} />
      )}
    </main>
  );
}

const root = createRoot(document.getElementById('root')!);
const sharedId = sharedRoadmapId(location.pathname);


function watchSharedRoadmap(sharing?: DevSharing) {
  let request: AbortController | undefined;
  let href: string | undefined;

  async function open(force = false) {
    if (!force && href === location.href) return;
    const requestedUrl = new URL(location.href);
    href = requestedUrl.href;
    request?.abort();
    request = new AbortController();
    const navigation = request;
    const current = () => {
      if (location.href !== requestedUrl.href) navigation.abort();
      return !navigation.signal.aborted;
    };
    const id = sharedRoadmapId(requestedUrl.pathname) ?? null;
    const fragment = requestedUrl.hash;
    const reference = id === 'drive' ? driveReferenceFromFragment(fragment) : null;
    const invalid = 'This shared file does not contain a valid roadmap.';
    const unavailable = 'Check that the roadmap still exists and that its owner has granted you access.';
    const show = (message: string, retry = false) => {
      if (current()) root.render(
        <main className="shared-roadmap-state">
          <div role="alert">
            <h1>Shared roadmap unavailable</h1>
            <p>{message}</p>
            {retry && <button className="button-primary" type="button" onClick={() => void open(true)}>Try again</button>}
          </div>
        </main>,
      );
    };
    const renderShared = (initial: RoadmapSnapshot) => {
      if (current()) root.render(<App key={requestedUrl.href} access="read-only" startup={{ initial }} />);
    };
    flushSync(() => root.render(
      <main className="shared-roadmap-state">
        <div className="shared-roadmap-spinner" role="status" aria-label="Loading shared roadmap" />
      </main>,
    ));
    if (!id || (id === 'drive' && !reference)) {
      show('This shared roadmap link is invalid.');
      return;
    }
    const provider = driveProvider(fragment, true, navigation.signal);
    if (sharing && reference) {
      const { service } = sharing.createSharingMock(requestedUrl.search);
      const recipientService = sharing.isMockFile(reference.id) ? service
        : sharing.withPublicDriveRetrieval(service, provider);
      root.render(<sharing.RecipientSharing mockPicker
        controller={sharing.recipientSharing(recipientService, reference.id, navigation.signal)}
        onOpen={renderShared} onUnavailable={() => show(invalid)} />);
      return;
    }

    try {
      const load = reference ? provider
        : import.meta.env.DEV ? (await import('./sharedRoadmapDemo')).loadDemoRoadmap : undefined;
      // Separate transport failures from schema failures.
      const blob = await load?.(id);
      if (!current()) return;
      if (!blob) return show(unavailable);
      try {
        renderShared((await loadSharedRoadmap(id, async () => blob)).initial);
      } catch {
        show(invalid);
      }
    } catch (error) {
      if (!current()) return;
      if (error instanceof DriveAccessError) {
        const config = __DRIVE_OWNER_CONFIG__;
        if (reference && config && (!__DRIVE_SHARING_DEV__ || requestedUrl.origin === 'http://localhost:5173')) {
          try {
            const real = await import('./driveSharing/realRecipient');
            if (current()) root.render(<real.RecipientSharing
              controller={real.createRecipient(config, reference, navigation.signal, current)}
              onOpen={renderShared} onUnavailable={() => show(invalid)} />);
          } catch {
            show('Google Drive authorization could not be loaded.', true);
          }
        } else show(unavailable);
      } else if (error instanceof DriveDataError) show(invalid);
      else if (error instanceof DriveNetworkError) show('Could not reach Google Drive. Check your connection and try again.', true);
      else if (error instanceof DriveServiceError) show('Google Drive could not complete the request. Try again.', true);
      else show(unavailable);
    }
  }

  window.addEventListener('hashchange', () => void open());
  window.addEventListener('popstate', () => void open());
  const historyNavigation = (window as Window & { navigation?: EventTarget }).navigation;
  historyNavigation?.addEventListener('currententrychange', () => void open());
  void open();
}

async function start() {
  const mode = __DRIVE_SHARING_DEV__ ? driveSharingMode(location.search) : undefined;
  const sharing = __DRIVE_SHARING_DEV__ && mode ? await import('./driveSharing/devSharing') : undefined;
  if (sharing && mode === 'scenarios') root.render(<sharing.ScenarioSelector />);
  else if (sharedId !== undefined) watchSharedRoadmap(sharing);
  else {
    const access: RoadmapAccess = import.meta.env.DEV && new URLSearchParams(location.search).has('read-only')
      ? 'read-only' : 'editable';
    let ownerUI: OwnerUI | undefined;
    if (access === 'editable') {
      if (sharing) {
        ownerUI = { ...sharing, createOwner: () => sharing.createOwner(location.search) };
      } else if (__DRIVE_OWNER_CONFIG__ && (!__DRIVE_SHARING_DEV__ || location.origin === 'http://localhost:5173')) {
        const config = __DRIVE_OWNER_CONFIG__;
        const real = await import('./driveSharing/realSharing');
        ownerUI = { ...real, createOwner: (revision) => real.createOwner(config, revision), persistent: true };
      }
    }
    root.render(<App access={access} startup={initializeRoadmap(access)} sharing={ownerUI} />);
  }
}
void start();
