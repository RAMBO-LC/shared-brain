import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Clipboard, FileText, FlaskConical, Layers3, Plus, Sparkles, X } from 'lucide-react';
import type { BrainCitation, BrainEntry, BrainInfo, BrainManifest, BrainPacket, BrainRate, BrainRetrieval } from '@shared/brain';
import { noteTitle } from '@shared/paths';
import { useStore } from '../../store/useStore';
import { PacketPreview } from '../reading/PacketPreview';
import { PromptLab, type ReasoningSettings } from './PromptLab';

const bytes = (count: number) => count.toLocaleString() + ' B';

function Sources({ title, sources, onOpen }: {
  title: string;
  sources: BrainCitation[];
  onOpen: (path: string) => void;
}) {
  if (!sources.length) return null;
  return (
    <section className="brain-sources">
      <h3>{title} <span>{sources.length}</span></h3>
      <ul>
        {sources.map((source, index) => (
          <li key={source.id + ':' + index}>
            <button type="button" onClick={() => onOpen(source.path)}>
              <FileText size={14} />
              <span>
                <strong>{source.heading}</strong>
                <small>{source.path}</small>
              </span>
              <ArrowUpRight size={13} />
            </button>
            <p>{source.reasons.join(' · ')}{source.modelCompressed ? ' · LLMLingua-2' : ''}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const demoPrompt = 'Review invitation acceptance, expiry and retry behavior.';

export type BrainPage = 'studio' | 'lab';

export function BrainStudio({ paneId, page, hasLab }: {
  paneId: string;
  page: BrainPage | null;
  hasLab: boolean;
}) {
  const open = page !== null;
  const lab = page === 'lab';
  const vault = useStore(state => state.vault);
  const openNote = useStore(state => state.openNote);
  const saveAll = useStore(state => state.saveAll);
  const focusPath = useStore(state => state.ui.contextNotes[paneId]);
  const clearContextNote = useStore(state => state.clearContextNote);
  const lastFocus = useRef<string | undefined>(undefined);
  const [info, setInfo] = useState<BrainInfo>();
  const [role, setRole] = useState('');
  const [task, setTask] = useState('');
  const [budget, setBudget] = useState('6000');
  const [rate, setRate] = useState('');
  const [labRate, setLabRate] = useState('0.65');
  const selectedRate = lab ? labRate : rate;
  const [original, setOriginal] = useState('');
  const [reasoning, setReasoning] = useState<ReasoningSettings>({ temperature: '0', topP: '0.9', maxOutputTokens: '100' });
  const [retrieval, setRetrieval] = useState<BrainRetrieval>({
    ranking: 'balanced', linkDepth: 1, maxPassages: 24, includeSources: true, includeHandoffs: true,
  });
  const [manifest, setManifest] = useState<BrainManifest>();
  const [packet, setPacket] = useState<BrainPacket>();
  const [packetRate, setPacketRate] = useState('');
  const previewRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'role' | 'handoff'>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    void window.vaultApi.brainInfo().then(result => {
      if (!active) return;
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setInfo(result.data);
      setRole(current => result.data.roles.some(item => item.id === current && item.status === 'active') ? current :
        result.data.roles.find(item => item.id === 'reviewer' && item.status === 'active')?.id ??
        result.data.roles.find(item => item.status === 'active')?.id ?? '');
    });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!info || focusPath === lastFocus.current) return;
    lastFocus.current = focusPath;
    setPacket(undefined);
    setError('');
    if (focusPath) {
      const owner = info.roles.find(item => item.status === 'active' &&
        (item.path === focusPath || focusPath.startsWith(`roles/${item.id}/`)));
      if (owner) setRole(owner.id);
    }
  }, [focusPath, info]);

  useEffect(() => {
    const columns = previewRef.current?.parentElement;
    if (packet && columns && columns.clientWidth > 0 && columns.clientWidth < 700) {
      previewRef.current?.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }
  }, [packet]);

  const roles = info?.roles.filter(item => item.status === 'active') ?? [];
  const selectedRole = roles.find(item => item.id === role);
  const validPassages = retrieval.maxPassages >= 1 && retrieval.maxPassages <= 100;
  const retained = manifest?.role === role && Boolean(manifest.passages.length);

  function openSource(path: string) {
    if (path.startsWith('roles/')) {
      const state = useStore.getState();
      const folders = path.split('/').slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join('/'));
      state.setExpandedFolders([...new Set([...state.workspace.expandedFolders, ...folders])]);
      state.setActiveLeftView('files');
    }
    void openNote(path, { paneId });
  }

  async function build() {
    setBusy(true);
    setError('');
    setStatus(selectedRate ? 'Selecting context and compressing eligible prose…' : 'Selecting context…');
    setPacket(undefined);
    try {
      await saveAll();
      if (Object.values(useStore.getState().buffers).some(buffer => buffer.dirty)) {
        throw new Error('Resolve unsaved note edits before compiling context.');
      }
      const result = await window.vaultApi.brainBuild({
        role,
        task,
        focusPath,
        budget: Number(budget),
        previous: retained ? manifest : undefined,
        rate: selectedRate ? Number(selectedRate) as BrainRate : undefined,
        retrieval,
      });
      if (!result.ok) throw new Error(result.error.message);
      if (useStore.getState().ui.contextNotes[paneId] !== focusPath) {
        setStatus('');
        return;
      }
      setOriginal(task);
      setPacket(result.data);
      setPacketRate(selectedRate);
      setStatus('');
    } catch (cause) {
      setStatus('');
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function copy(current: BrainPacket) {
    try {
      await navigator.clipboard.writeText(current.markdown);
      setStatus('Packet copied');
    } catch {
      setError('Open Source and copy the Markdown from there.');
    }
  }

  async function add(input: BrainEntry) {
    setBusy(true);
    setError('');
    try {
      const result = await window.vaultApi.brainAdd(input);
      if (!result.ok) throw new Error(result.error.message);
      useStore.setState({ tree: result.data.tree, links: result.data.links });
      setMode(undefined);
      openSource(result.data.path);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={lab ? 'brain-studio is-lab' : 'brain-studio'}
      role="tabpanel" aria-label={lab ? 'Prompt lab' : 'Context studio'} hidden={!open}>
      <header className="brain-workspace-heading">
        <span className="brain-workspace-icon">{lab ? <FlaskConical size={23} /> : <Layers3 size={23} />}</span>
        <div>
          <h2>{lab ? 'Prompt Lab' : 'Context Studio'}</h2>
          <p>{lab ? 'Tune retrieval, compare prompts, and inspect the context behind each change.' : 'Build a prompt from your team’s Markdown memory.'}</p>
        </div>
      </header>
      <div className="brain-grid">
        <div className="brain-compose">
          <div className="brain-section-heading">
            <h3><Layers3 size={16} /> Task and role</h3>
            <button type="button" className="button ghost sm" onClick={() => setMode(mode === 'role' ? undefined : 'role')}>
              <Plus size={14} /> Role
            </button>
            <button type="button" className="button ghost sm" disabled={roles.length < 2}
              onClick={() => setMode(mode === 'handoff' ? undefined : 'handoff')}>
              <Plus size={14} /> Handoff
            </button>
          </div>
          {mode ? <EntryForm key={mode} kind={mode} roles={roles} busy={busy} onAdd={input => void add(input)} /> : null}
          <form className="brain-form" onSubmit={event => { event.preventDefault(); void build(); }}>
            <label>Agent role
              <select aria-label="Agent role" value={role} onChange={event => {
                setRole(event.target.value);
                setManifest(undefined);
                setPacket(undefined);
              }} disabled={busy || !roles.length}>
                {!roles.length ? <option value="">Create a role to get started</option> : null}
                {roles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
            <div className="brain-role-links">
              <button type="button" className="brain-text-button" disabled={busy} onClick={() => {
                if (info?.teamPath) openSource(info.teamPath);
                else void add({ kind: 'team' });
              }}>{info?.teamPath ? 'Open team role map' : 'Create team role map'}</button>
              {selectedRole ? <button type="button" className="brain-text-button"
                onClick={() => openSource(selectedRole.path)}>Open role profile</button> : null}
            </div>
            {focusPath && <div className="brain-focus-note">
              <FileText size={16} />
              <span><small>Selected context</small><strong title={focusPath}>{noteTitle(focusPath)}</strong></span>
              <button type="button" className="icon-button" aria-label="Remove selected context note"
                disabled={busy} onClick={() => clearContextNote(paneId)}><X size={15} /></button>
            </div>}
            <label>Prompt
              <textarea value={task} onChange={event => setTask(event.target.value)}
                rows={6} required maxLength={20000} spellCheck={false} disabled={busy}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (role && task.trim() && validPassages) event.currentTarget.form?.requestSubmit();
                }}
                placeholder="Describe what the agent should do. Paste any background you would normally include." />
            </label>
            {vault?.name === 'Shared Brain Demo' ?
              <button type="button" className="brain-text-button" disabled={busy} onClick={() => setTask(demoPrompt)}>
                Try an invitation review
              </button> : null}
            <div className="brain-options">
              <label>Budget (bytes)
                <input type="number" min="1000" max="50000" step="1" required value={budget}
                  disabled={busy} onChange={event => setBudget(event.target.value)} />
              </label>
              <label>Prose compression
                <select aria-label="Prose compression" value={selectedRate} disabled={busy} onChange={event => lab ? setLabRate(event.target.value) : setRate(event.target.value)}>
                  <option value="">Exact reuse only</option>
                  <option value="0.8">LLMLingua-2 · 80%</option>
                  <option value="0.65">LLMLingua-2 · 65%</option>
                  <option value="0.5">LLMLingua-2 · 50%</option>
                </select>
              </label>
            </div>
            <details className="brain-parameters">
              <summary>Context retrieval</summary>
              <div className="brain-parameter-grid">
                <label>Ranking
                  <select aria-label="Ranking" value={retrieval.ranking} disabled={busy}
                    onChange={event => setRetrieval(value => ({ ...value, ranking: event.target.value as BrainRetrieval['ranking'] }))}>
                    <option value="balanced">Balanced</option>
                    <option value="task">Task matches</option>
                    <option value="role">Role context</option>
                  </select>
                </label>
                <label>Link expansion
                  <select aria-label="Link expansion" value={retrieval.linkDepth} disabled={busy}
                    onChange={event => setRetrieval(value => ({ ...value, linkDepth: Number(event.target.value) as BrainRetrieval['linkDepth'] }))}>
                    <option value={0}>None</option><option value={1}>One hop</option><option value={2}>Two hops</option>
                  </select>
                </label>
                <label>New memory passages
                  <input type="number" min="1" max="100" step="1" required disabled={busy} value={retrieval.maxPassages || ''}
                    onChange={event => setRetrieval(value => ({ ...value, maxPassages: Number(event.target.value) }))} />
                </label>
                <div className="brain-parameter-checks">
                  <label><input type="checkbox" checked={retrieval.includeSources} disabled={busy}
                    onChange={event => setRetrieval(value => ({ ...value, includeSources: event.target.checked }))} /> Original sources</label>
                  <label><input type="checkbox" checked={retrieval.includeHandoffs} disabled={busy}
                    onChange={event => setRetrieval(value => ({ ...value, includeHandoffs: event.target.checked }))} /> Role handoffs</label>
                </div>
              </div>
            </details>
            <button type="submit" className="button primary brain-build" title="Compile context (Ctrl/⌘+Enter)" disabled={busy || !role || !task.trim() || !validPassages}>
              <Sparkles size={15} /> {busy ? 'Working…' : 'Compile context'}
            </button>
          </form>
          {retained ? (
            <div className="brain-retained">
              <span>Reusing memory from packets marked as sent.</span>
              <button type="button" className="brain-text-button" disabled={busy} onClick={() => {
                setManifest(undefined);
                setPacket(undefined);
                setStatus('Conversation reset');
              }}>Start fresh</button>
            </div>
          ) : null}
          {error ? <p className="brain-error" role="alert">{error}</p> : null}
          {info?.issues.length ? (
            <details className="brain-issues">
              <summary>{info.issues.length} vault issues</summary>
              <ul>{info.issues.map((issue, index) => <li key={index}>{issue.id} · {issue.message}</li>)}</ul>
            </details>
          ) : null}
        </div>
        <div className="brain-output" ref={previewRef}>
          <div className="brain-section-heading">
            <h3><FileText size={16} /> Preview</h3>
            {packet ? <div className="brain-handoff-actions">
              <button type="button" className="button ghost sm" onClick={() => void copy(packet)}>
                <Clipboard size={14} /> Copy packet
              </button>
              {manifest === packet.manifest ? <span className="brain-delivered"><Check size={14} /> Marked as sent</span> :
                <button type="button" className="button sm" onClick={() => {
                  setManifest(packet.manifest);
                  setStatus('This packet can now be reused for follow-ups in the same agent conversation.');
                }}>Mark as sent</button>}
            </div> : null}
          </div>
          <p className="brain-status" role="status">{status}</p>
          {packet ? (
            <>
              <dl className="brain-metrics">
                <div><dt>Packet</dt><dd>{bytes(packet.used)}</dd></div>
                <div><dt>Prompt trimmed</dt><dd>{bytes(packet.compression.original - packet.compression.reduced)}</dd></div>
                <div><dt>Reused</dt><dd>{bytes(packet.compression.reusedBytes)}</dd></div>
                {packet.compression.modelSaved > 0 ? <div><dt>Model savings</dt><dd>{bytes(packet.compression.modelSaved)}</dd></div> : null}
              </dl>
              {packetRate !== selectedRate && <p className="brain-packet-recipe">
                This preview used {packetRate ? `LLMLingua-2 at a ${Number(packetRate) * 100}% target rate` : 'exact reuse only'}. Compile again to apply the current compression setting.
              </p>}
              <progress aria-label="Context budget used" value={packet.used} max={packet.budget} />
              {hasLab && <PromptLab hidden={!lab} packet={packet} original={original} roleTitle={selectedRole?.title ?? packet.role}
                reasoning={reasoning} onReasoning={setReasoning} onOpen={openSource} />}
              {!lab && <PacketPreview markdown={packet.markdown} onOpen={openSource} />}
              {packet.invalidated.length ? <p>Updated memory: {packet.invalidated.join(', ')}</p> : null}
              <Sources title="Sent in this packet" sources={packet.included} onOpen={openSource} />
              <Sources title="Already in the conversation" sources={packet.reused} onOpen={openSource} />
              {packet.skipped.length ? <details className="brain-issues"><summary>{packet.skipped.length} passages skipped</summary>
                <ul>{packet.skipped.map((source, index) => <li key={index}>{source.heading} · {source.reason}</li>)}</ul>
              </details> : null}
            </>
          ) : (
            <div className="brain-empty">
              <Layers3 size={29} strokeWidth={1.4} />
              <p>{busy ? 'Preparing the packet…' : 'Compile a task to see the Markdown packet and the notes it draws from.'}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EntryForm({ kind, roles, busy, onAdd }: {
  kind: 'role' | 'handoff';
  roles: BrainInfo['roles'];
  busy: boolean;
  onAdd: (input: BrainEntry) => void;
}) {
  return (
    <form className="brain-form brain-entry" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const title = String(data.get('title') ?? '');
      if (kind === 'role') onAdd({ kind, title, parent: String(data.get('parent') ?? '') });
      else onAdd({
        kind, title, from: String(data.get('from') ?? ''), to: String(data.get('to') ?? ''),
        summary: String(data.get('summary') ?? ''),
      });
    }}>
      <label>{kind === 'role' ? 'Role name' : 'Handoff title'}
        <input name="title" required maxLength={100} disabled={busy} />
      </label>
      {kind === 'role' ? <label>Inherit from
        <select name="parent" disabled={busy}>
          <option value="">No parent</option>
          {roles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label> : <>
        <div className="brain-options">
          <label><span id="brain-from-label">From</span>
            <select name="from" aria-labelledby="brain-from-label" required disabled={busy}>{roles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
          </label>
          <label><span id="brain-to-label">To</span>
            <select name="to" aria-labelledby="brain-to-label" required disabled={busy} defaultValue={roles[1]?.id}>
              {roles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>
        </div>
        <label>What should the next agent know?
          <textarea name="summary" rows={3} required disabled={busy} />
        </label>
      </>}
      <button type="submit" className="button ghost sm" disabled={busy}>Create {kind}</button>
    </form>
  );
}
