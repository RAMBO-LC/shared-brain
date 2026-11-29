import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpRight, BookOpen, FileText, Layers3, Link2, Network, Search, UsersRound } from 'lucide-react';
import type { BrainInfo } from '@shared/brain';
import { isMarkdownPath, noteTitle } from '@shared/paths';
import { LAB_TAB, ROLES_TAB, STUDIO_TAB } from '../../store/types';
import { useStore } from '../../store/useStore';

function useBrainInfo() {
  const tree = useStore(state => state.tree);
  const [info, setInfo] = useState<BrainInfo>();
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void window.vaultApi.brainInfo().then(result => {
      if (cancelled) return;
      if (result.ok) {
        setInfo(result.data);
        setError('');
      } else {
        setError(result.error.message);
      }
    });
    return () => { cancelled = true; };
  }, [tree]);
  return { info, error };
}

export function OverviewPage() {
  const vaultName = useStore(state => state.vault?.name);
  const recent = useStore(state => state.workspace.recentFiles);
  const graph = useStore(state => state.links);
  const openNote = useStore(state => state.openNote);
  const openToolTab = useStore(state => state.openToolTab);
  const openGraph = useStore(state => state.openGraph);
  const createNote = useStore(state => state.createNote);
  const { info, error } = useBrainInfo();
  const activeRoles = info?.roles.filter(role => role.status === 'active').length;
  const resolvedLinks = useMemo(() => graph.edges.filter(edge => edge.to).length, [graph.edges]);
  const notes = recent.length ? recent.slice(0, 5) : graph.nodes
    .filter(node => node.path !== info?.teamPath && !node.path.startsWith('roles/'))
    .slice(0, 5).map(node => node.path);
  const metrics = [
    { label: 'Markdown notes', value: graph.nodes.length, Icon: FileText },
    { label: 'Active roles', value: activeRoles, Icon: UsersRound, action: () => openToolTab(ROLES_TAB) },
    { label: 'Resolved links', value: resolvedLinks, Icon: Link2, action: () => openGraph() },
  ];

  return (
    <div className="vault-page" role="tabpanel" aria-label="Workspace overview">
      <header className="vault-page-header">
        <div>
          <p className="vault-page-location">{vaultName} <span>/</span> Workspace</p>
          <h1>Overview</h1>
          <p>Browse team memory and prepare context for your agents.</p>
        </div>
        <div className="vault-page-actions">
          <button type="button" className="button" onClick={() => void createNote()}>New note</button>
          <button type="button" className="button primary" onClick={() => openToolTab(STUDIO_TAB)}><Layers3 size={16} /> Prepare context</button>
        </div>
      </header>

      <div className="vault-metrics">
        {metrics.map(({ label, value, Icon, action }) => (
          <div className="vault-metric" key={label}>
            <span className="vault-metric-icon"><Icon size={17} /></span>
            <strong>{value?.toLocaleString() ?? '…'}</strong>
            {action ? <button type="button" onClick={action}>{label}<ArrowUpRight size={14} /></button> : <span>{label}</span>}
          </div>
        ))}
      </div>

      <div className="vault-overview-grid">
        <section className="workspace-card">
          <header className="workspace-card-heading"><h2>{recent.length ? 'Recently opened' : 'Notes in this vault'}</h2></header>
          {notes.length ? <ul className="vault-note-list">{notes.map(path => (
            <li key={path}><button type="button" onClick={() => void openNote(path)}>
              <span className="vault-row-icon"><FileText size={16} /></span>
              <span><strong>{noteTitle(path)}</strong><small>{path}</small></span>
              <ArrowUpRight size={16} />
            </button></li>
          ))}</ul> : <p className="workspace-card-empty">Create a note to start building this vault.</p>}
        </section>
        <div className="vault-side-stack">
          <section className="workspace-card workspace-card-accent">
            <header className="workspace-card-heading"><BookOpen size={18} /><h2>Team role map</h2></header>
            <p>Find who owns a workflow and what context the team shares.</p>
            <button type="button" className="button" onClick={() => {
              if (info?.teamPath) void openNote(info.teamPath);
              else openToolTab(ROLES_TAB);
            }}>
              {info?.teamPath ? 'Read team role map' : 'Browse roles'}<ArrowRight size={15} />
            </button>
          </section>
          <section className="workspace-card">
            <header className="workspace-card-heading"><Network size={18} /><h2>Knowledge graph</h2></header>
            <p>{graph.unresolved.length ? `${graph.unresolved.length} unresolved links in this vault.` : 'Explore relationships between notes and roles.'}</p>
            <button type="button" className="button" onClick={() => openGraph()}>Explore graph<ArrowUpRight size={15} /></button>
          </section>
          <button type="button" className="vault-lab-link" onClick={() => openToolTab(LAB_TAB)}>
            Compare prompts in Prompt Lab <ArrowUpRight size={15} />
          </button>
        </div>
      </div>
      {error && <p className="brain-error" role="alert">{error}</p>}
    </div>
  );
}

export function RolesPage() {
  const { info, error } = useBrainInfo();
  const files = useStore(state => state.tree.files);
  const openNote = useStore(state => state.openNote);
  const openGraph = useStore(state => state.openGraph);
  const openToolTab = useStore(state => state.openToolTab);
  const focusContextNote = useStore(state => state.focusContextNote);
  const [search, setSearch] = useState('');
  const roleFiles = useMemo(() => {
    const folders = new Map<string, string[]>();
    for (const file of files) {
      if (!file.startsWith('roles/') || !isMarkdownPath(file)) continue;
      const id = file.split('/')[1];
      if (!id || !file.startsWith(`roles/${id}/`)) continue;
      const current = folders.get(id) ?? [];
      current.push(file);
      folders.set(id, current);
    }
    return folders;
  }, [files]);

  const query = search.trim().toLowerCase();
  const roles = info?.roles.filter(role => `${role.title} ${role.id}`.toLowerCase().includes(query)) ?? [];
  return (
    <div className="vault-page" role="tabpanel" aria-label="Roles directory">
      <header className="vault-page-header">
        <div><h1>Roles</h1><p>Explore role profiles, responsibilities, and the Markdown in each role folder.</p></div>
        <div className="vault-page-actions">
          {info?.teamPath && <button type="button" className="button" onClick={() => void openNote(info.teamPath!)}><BookOpen size={16} /> Team role map</button>}
          <button type="button" className="button primary" onClick={() => openToolTab(STUDIO_TAB)}><Layers3 size={16} /> Context Studio</button>
        </div>
      </header>
      <div className="vault-role-toolbar">
        <label className="vault-role-search"><Search size={17} /><input type="search" placeholder="Find a role…" aria-label="Find a role" value={search}
          onChange={event => setSearch(event.target.value)} /></label>
        {info && <span>{roles.length} {roles.length === 1 ? 'role' : 'roles'}</span>}
      </div>
      {error && <p className="brain-error" role="alert">{error}</p>}
      {!info && !error && <p className="workspace-card-empty">Loading roles…</p>}
      {info && !roles.length && <p className="workspace-card-empty">{search ? 'No roles match your search.' : 'Create a role in Context Studio to start adding team memory.'}</p>}
      <div className="vault-role-grid">
        {roles.map(role => {
          const context = (roleFiles.get(role.id) ?? []).filter(file => file !== role.path);
          return (
            <section className="workspace-card vault-role-card" key={role.id}>
              <header className="workspace-card-heading">
                <span className="vault-metric-icon"><UsersRound size={18} /></span>
                <div><h2>{role.title}</h2><small>{role.id}</small></div>
                <span className="vault-role-status" data-active={role.status === 'active'}>{role.status}</span>
              </header>
              <button type="button" className="vault-profile-link" onClick={() => void openNote(role.path)}>
                <BookOpen size={16} /> Read profile <ArrowUpRight size={15} />
              </button>
              {context.length ? <details className="vault-role-notes">
                <summary>{context.length} context {context.length === 1 ? 'note' : 'notes'}</summary>
                <ul className="vault-note-list">{context.map(path => <li key={path}>
                  <button type="button" onClick={() => void openNote(path)}>
                    <FileText size={15} /><span><strong>{noteTitle(path)}</strong><small>{path}</small></span><ArrowUpRight size={15} />
                  </button>
                </li>)}</ul>
              </details> : <p className="workspace-card-empty">No context notes in this role folder.</p>}
              <div className="vault-role-actions">
                {role.status === 'active' && <button type="button" className="button sm" onClick={() => focusContextNote(role.path)}>Prepare context</button>}
                <button type="button" className="button ghost sm" onClick={async () => {
                  await openNote(role.path);
                  openGraph({ local: true });
                }}>Show connections</button>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
