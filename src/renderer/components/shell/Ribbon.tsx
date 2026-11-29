import { CalendarDays, Files, FlaskConical, Layers3, LayoutGrid, Network, Settings, UsersRound } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { GRAPH_TAB, LAB_TAB, OVERVIEW_TAB, ROLES_TAB, SETTINGS_TAB, STUDIO_TAB, TOOL_TITLES } from '../../store/types';
import { IconButton } from '../ui/IconButton';

const destinations = [
  { tab: OVERVIEW_TAB, Icon: LayoutGrid, label: 'Workspace overview' },
  { tab: ROLES_TAB, Icon: UsersRound, label: 'Roles directory' },
  { tab: GRAPH_TAB, Icon: Network, label: 'Graph view (Ctrl+G)' },
  { tab: STUDIO_TAB, Icon: Layers3, label: 'Context studio' },
  { tab: LAB_TAB, Icon: FlaskConical, label: 'Prompt lab' },
] as const;

export function Ribbon({ filesOpen, onFiles }: { filesOpen: boolean; onFiles: () => void }) {
  const selected = useStore(state => state.workspace.panes.find(pane => pane.id === state.workspace.activePaneId)?.activeTab);
  const openToolTab = useStore(state => state.openToolTab);
  const openDailyNote = useStore(state => state.openDailyNote);
  const vault = useStore(state => state.vault);

  return (
    <nav className="ribbon" aria-label="Ribbon">
      <div className="ribbon-vault" title={vault?.name}><span className="ribbon-vault-dot" />{vault?.name}</div>
      {destinations.map(({ tab, Icon, label }, index) => (
        <div className="ribbon-entry" key={tab}>
          {index === 1 && <IconButton label="Browse vault files" active={filesOpen} onClick={onFiles}>
            <Files size={17} /><span>Files</span>
          </IconButton>}
          <IconButton label={label} active={selected === tab} onClick={() => openToolTab(tab)}>
            <Icon size={17} /><span>{TOOL_TITLES[tab]}</span>
          </IconButton>
        </div>
      ))}
      <span className="ribbon-spacer" />
      <IconButton label="Today's daily note" onClick={() => void openDailyNote()}>
        <CalendarDays size={17} /><span>Daily note</span>
      </IconButton>
      <IconButton label="Settings (Ctrl+,)" active={selected === SETTINGS_TAB} onClick={() => openToolTab(SETTINGS_TAB)}>
        <Settings size={17} /><span>Settings</span>
      </IconButton>
    </nav>
  );
}
