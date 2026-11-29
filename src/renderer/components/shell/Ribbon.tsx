import {
  CalendarDays,
  Layers3,
  FlaskConical,
  FolderOpen,
  Network,
  Search,
  Settings,
} from 'lucide-react';
import { useStore } from '../../store/useStore';
import { GRAPH_TAB, LAB_TAB, SETTINGS_TAB, STUDIO_TAB } from '../../store/types';
import { IconButton } from '../ui/IconButton';

export function Ribbon() {
  const selected = useStore(state => state.workspace.panes.find(pane => pane.id === state.workspace.activePaneId)?.activeTab);
  const openToolTab = useStore(state => state.openToolTab);
  const focusSearch = useStore((state) => state.focusSearch);
  const openGraph = useStore((state) => state.openGraph);
  const openDailyNote = useStore((state) => state.openDailyNote);
  const setSettingsOpen = useStore((state) => state.setSettingsOpen);
  const showPicker = useStore((state) => state.showPicker);

  return (
    <nav className="ribbon" aria-label="Ribbon">
      <IconButton label="Context studio" active={selected === STUDIO_TAB} onClick={() => openToolTab(STUDIO_TAB)}>
        <Layers3 size={18} />
      </IconButton>
      <IconButton label="Prompt lab" active={selected === LAB_TAB} onClick={() => openToolTab(LAB_TAB)}>
        <FlaskConical size={18} />
      </IconButton>
      <IconButton label="Graph view (Ctrl+G)" active={selected === GRAPH_TAB} onClick={() => openGraph()}>
        <Network size={18} />
      </IconButton>
      <span className="ribbon-spacer" />
      <IconButton label="Search vault (Ctrl+Shift+F)" onClick={() => focusSearch()}>
        <Search size={18} />
      </IconButton>
      <IconButton label="Today's daily note" onClick={() => void openDailyNote()}>
        <CalendarDays size={18} />
      </IconButton>
      <IconButton label="Change vault" onClick={() => void showPicker()}>
        <FolderOpen size={18} />
      </IconButton>
      <IconButton label="Settings (Ctrl+,)" active={selected === SETTINGS_TAB} onClick={() => setSettingsOpen(true)}>
        <Settings size={18} />
      </IconButton>
    </nav>
  );
}
