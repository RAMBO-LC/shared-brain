import { useEffect, useState, useSyncExternalStore } from 'react';
import clsx from 'clsx';
import { AlertTriangle, FolderOpen, PanelLeft, PanelRight, RefreshCw } from 'lucide-react';
import { useStore } from './store/useStore';
import { useTheme } from './hooks/useTheme';
import { useAppEvents } from './hooks/useAppEvents';
import { useGlobalHotkeys } from './hooks/useGlobalHotkeys';
import { useCtrlScrollZoom } from './hooks/useCtrlScrollZoom';
import { TitleBar } from './components/shell/TitleBar';
import { Ribbon } from './components/shell/Ribbon';
import { Sidebar } from './components/shell/Sidebar';
import { Resizer } from './components/shell/Resizer';
import { StatusBar } from './components/shell/StatusBar';
import { IconButton } from './components/ui/IconButton';
import { Pane } from './components/workspace/Pane';
import { QuickSwitcher } from './components/overlays/QuickSwitcher';
import { CommandPalette } from './components/overlays/CommandPalette';
import { VaultPicker } from './components/overlays/VaultPicker';
import { Dialogs } from './components/overlays/Dialogs';
import { isToolTab } from './store/types';
import { Toasts } from './components/overlays/Toasts';

function LoadingScreen() {
  return (
    <div className="vault-picker">
      <header className="picker-header">
        <span>Shared Brain</span>
        <span>Starting…</span>
      </header>
      <div className="picker-loading">
        <span className="spinner" aria-hidden="true" />
        <span>Opening your vault…</span>
      </div>
    </div>
  );
}

function BootErrorScreen({ message }: { message: string | null }) {
  const bootstrap = useStore((state) => state.bootstrap);
  const chooseAndOpenVault = useStore((state) => state.chooseAndOpenVault);
  return (
    <div className="vault-picker">
      <header className="picker-header">
        <span>Shared Brain</span>
        <span>Startup error</span>
      </header>
      <div className="boot-error" role="alert">
        <h2>
          <AlertTriangle size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          The app could not start
        </h2>
        <p className="dialog-text">
          The vault registry could not be read. You can retry, or open a specific folder as your
          vault.
        </p>
        <pre>{message ?? 'Unknown error'}</pre>
        <div className="picker-actions">
          <button type="button" className="button primary" onClick={() => void bootstrap()}>
            <RefreshCw size={15} />
            Try again
          </button>
          <button
            type="button"
            className="button ghost"
            onClick={() => void chooseAndOpenVault('open')}
          >
            <FolderOpen size={15} />
            Open a vault
          </button>
        </div>
      </div>
    </div>
  );
}

const compactQuery = '(max-width: 900px)';
function subscribeToViewport(notify: () => void) {
  const media = window.matchMedia(compactQuery);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

function WorkspaceShell() {
  const compact = useSyncExternalStore(subscribeToViewport, () => window.matchMedia(compactQuery).matches);
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  const panes = useStore((state) => state.workspace.panes);
  const activePaneId = useStore((state) => state.workspace.activePaneId);
  const horizontal = useStore((state) => state.workspace.splitDirection === 'horizontal');
  const leftOpen = useStore((state) => state.workspace.leftOpen);
  const rightOpen = useStore((state) => state.workspace.rightOpen);
  const leftWidth = useStore((state) => state.workspace.leftWidth);
  const rightWidth = useStore((state) => state.workspace.rightWidth);
  const setLeftOpen = useStore((state) => state.setLeftOpen);
  const setRightOpen = useStore((state) => state.setRightOpen);
  const setLeftWidth = useStore((state) => state.setLeftWidth);
  const setRightWidth = useStore((state) => state.setRightWidth);
  const searchNonce = useStore(state => state.ui.focusSearchNonce);
  const tab = panes.find(pane => pane.id === activePaneId)?.activeTab;
  const noteTools = !tab || !isToolTab(tab);
  const floatingLeft = compact || !noteTools;
  useEffect(() => { setDrawer(null); }, [tab]);
  useEffect(() => {
    if (searchNonce) setDrawer('left');
  }, [searchNonce]);
  const showLeft = floatingLeft ? drawer === 'left' : leftOpen;
  const showRight = noteTools && (compact ? drawer === 'right' : rightOpen);
  const drawerVisible = (floatingLeft && showLeft) || (compact && showRight);
  useEffect(() => {
    if (!drawerVisible) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setDrawer(null);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [drawerVisible]);
  function toggleSidebar(side: 'left' | 'right') {
    if (compact || (side === 'left' && floatingLeft)) setDrawer(current => current === side ? null : side);
    else if (side === 'left') setLeftOpen(!leftOpen);
    else setRightOpen(!rightOpen);
  }

  return (
    <div className="app">
      <TitleBar leftOpen={showLeft} rightOpen={showRight} rightAvailable={noteTools} onToggleSidebar={toggleSidebar} />
      <div className={clsx('app-body', compact && 'is-compact', floatingLeft && 'has-floating-sidebar')}>
        <Ribbon filesOpen={showLeft} onFiles={() => {
          const alreadyBrowsing = showLeft && useStore.getState().workspace.activeLeftView === 'files';
          useStore.getState().setActiveLeftView('files');
          if (floatingLeft) setDrawer(alreadyBrowsing ? null : 'left');
        }} />
        {drawerVisible && <button type="button" className="sidebar-backdrop" aria-label="Dismiss sidebar" onClick={() => setDrawer(null)} />}
        {showLeft ? (
          <Sidebar side="left" onClose={() => toggleSidebar('left')} />
        ) : !floatingLeft && (
          <div className="sidebar-collapsed">
            <IconButton label="Show left sidebar" onClick={() => setLeftOpen(true)}>
              <PanelLeft size={18} />
            </IconButton>
          </div>
        )}
        {!floatingLeft && leftOpen && (
          <Resizer side="left" width={leftWidth} onChange={setLeftWidth} label="Resize left sidebar" />
        )}
        <main className="app-main">
          <div className={clsx('workspace', (horizontal || compact) && 'is-horizontal')}>
            {panes.map((pane) => (
              <Pane
                key={pane.id}
                paneId={pane.id}
                tabs={pane.tabs}
                activeTab={pane.activeTab}
                active={pane.id === activePaneId}
              />
            ))}
          </div>
          <StatusBar />
        </main>
        {showRight ? (
          <Sidebar side="right" onClose={() => toggleSidebar('right')} />
        ) : !compact && noteTools && (
          <div className="sidebar-collapsed sidebar-collapsed-right">
            <IconButton label="Show right sidebar" onClick={() => setRightOpen(true)}>
              <PanelRight size={18} />
            </IconButton>
          </div>
        )}
        {!compact && showRight && (
          <Resizer
            side="right"
            width={rightWidth}
            onChange={setRightWidth}
            label="Resize right sidebar"
          />
        )}
      </div>

      <QuickSwitcher />
      <CommandPalette />
      <Dialogs />
      <Toasts />
    </div>
  );
}

export function App() {
  useTheme();
  useAppEvents();
  useGlobalHotkeys();
  useCtrlScrollZoom();

  const status = useStore((state) => state.status);
  const bootError = useStore((state) => state.bootError);
  const bootstrap = useStore((state) => state.bootstrap);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    document.title = 'Shared Brain';
  }, []);

  if (status === 'loading') return <LoadingScreen />;
  if (status === 'error') return <BootErrorScreen message={bootError} />;
  if (status === 'picker') return <VaultPicker />;
  return <WorkspaceShell />;
}
