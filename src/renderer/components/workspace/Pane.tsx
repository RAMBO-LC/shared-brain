import clsx from 'clsx';
import { useStore } from '../../store/useStore';
import { EmptyPane } from './EmptyPane';
import { NoteView } from './NoteView';
import { GRAPH_TAB, LAB_TAB, OVERVIEW_TAB, ROLES_TAB, SETTINGS_TAB, STUDIO_TAB, isToolTab } from '../../store/types';
import { BrainStudio } from '../overlays/BrainStudio';
import { SettingsPage } from './SettingsPage';
import { GraphView } from './GraphView';
import { TabStrip } from './TabStrip';
import { OverviewPage, RolesPage } from './VaultPages';

interface PaneProps {
  paneId: string;
  tabs: string[];
  activeTab: string | null;
  active: boolean;
}

export function Pane({ paneId, tabs, activeTab, active }: PaneProps) {
  const setActivePane = useStore((state) => state.setActivePane);

  return (
    <section
      className={clsx('pane', active && 'is-active')}
      aria-label="Editor pane"
      onMouseDown={() => setActivePane(paneId)}
      onFocusCapture={() => setActivePane(paneId)}
    >
      <TabStrip paneId={paneId} tabs={tabs} activeTab={activeTab} />
      {activeTab === OVERVIEW_TAB && <OverviewPage />}
      {activeTab === ROLES_TAB && <RolesPage />}
      {tabs.includes(GRAPH_TAB) && <GraphView paneId={paneId} visible={activeTab === GRAPH_TAB} />}
      {(tabs.includes(STUDIO_TAB) || tabs.includes(LAB_TAB)) &&
        <BrainStudio paneId={paneId} hasLab={tabs.includes(LAB_TAB)}
          page={activeTab === STUDIO_TAB ? 'studio' : activeTab === LAB_TAB ? 'lab' : null} />}
      {activeTab === SETTINGS_TAB && <SettingsPage />}
      {activeTab && !isToolTab(activeTab) && <NoteView paneId={paneId} path={activeTab} />}
      {!activeTab && <EmptyPane />}
    </section>
  );
}
