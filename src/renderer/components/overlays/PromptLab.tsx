import { useState } from 'react';
import { ArrowUpRight, GitMerge, Sparkles } from 'lucide-react';
import type { BrainCitation, BrainExplanation, BrainPacket } from '@shared/brain';

export type ReasoningSettings = { temperature: string; topP: string; maxOutputTokens: string };

export function PromptLab({ hidden, packet, original, roleTitle, reasoning, onReasoning, onOpen }: {
  hidden: boolean;
  packet: BrainPacket;
  original: string;
  roleTitle: string;
  reasoning: ReasoningSettings;
  onReasoning: (settings: ReasoningSettings) => void;
  onOpen: (path: string) => void;
}) {
  const [comparison, setComparison] = useState<'prepared' | 'original' | 'both'>('prepared');
  const [group, setGroup] = useState<'all' | 'sent' | 'reused'>('all');
  const { temperature, topP, maxOutputTokens } = reasoning;
  const [explanation, setExplanation] = useState<BrainExplanation>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const paths = new Map<string, { citation: BrainCitation; sent: boolean; reused: boolean }>();
  for (const citation of packet.reused) {
    if (!paths.has(citation.path)) paths.set(citation.path, { citation, sent: false, reused: true });
  }
  for (const citation of packet.included) {
    const previous = paths.get(citation.path);
    if (!previous?.sent) paths.set(citation.path, { citation, sent: true, reused: !!previous?.reused });
  }
  const nodes = [...paths.values()];
  const shown = nodes.filter(item => group === 'all' || item[group]).slice(0, 10);
  const trimmedBytes = packet.compression.original - packet.compression.reduced;
  async function explain() {
    setPending(true);
    setError('');
    try {
      const response = await window.vaultApi.brainExplain({
        included: packet.included.length,
        reused: packet.reused.length,
        modelSaved: packet.compression.modelSaved,
        trimmedBytes,
        packetBytes: packet.used,
        sources: nodes.slice(0, 8).map(({ citation, sent }) => (sent ? 'Sent: ' : 'Reused: ') + citation.title.slice(0, 150)),
        temperature: Number(temperature),
        topP: Number(temperature) === 0 ? 0.9 : Number(topP),
        maxOutputTokens: Number(maxOutputTokens),
      });
      if (!response.ok) throw new Error(response.error.message);
      setExplanation(response.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="prompt-lab" hidden={hidden}>
      <div className="lab-switch" aria-label="Compare prompts">
        <button type="button" aria-pressed={comparison === 'prepared'} onClick={() => setComparison('prepared')}>Prepared packet</button>
        <button type="button" aria-pressed={comparison === 'original'} onClick={() => setComparison('original')}>Original prompt</button>
        <button type="button" aria-pressed={comparison === 'both'} onClick={() => setComparison('both')}>Both</button>
      </div>
      <div className={comparison === 'both' ? 'lab-compare is-split' : 'lab-compare'}>
        {comparison !== 'prepared' && <label>Original prompt
          <textarea className="brain-packet" readOnly value={original} rows={8} />
        </label>}
        {comparison !== 'original' && <label>Markdown context packet
          <textarea className="brain-packet" readOnly value={packet.markdown} rows={8} />
        </label>}
      </div>
      <section className="lab-explain">
        <form onSubmit={event => { event.preventDefault(); void explain(); }}>
          <div className="brain-section-heading">
            <h3><Sparkles size={16} /> Why it changed</h3>
            <button type="submit" className="button primary sm" disabled={pending}>
              {pending ? 'Running Qwen…' : explanation ? 'Explain again' : 'Explain with local model'}
            </button>
          </div>
          <details className="brain-parameters">
            <summary>Reasoning model settings</summary>
            <div className="brain-parameter-grid lab-model-parameters">
              <label>Temperature
                <input type="number" min="0" max="1.5" step=".05" value={temperature} required disabled={pending}
                  onChange={event => onReasoning({ ...reasoning, temperature: event.target.value })} />
              </label>
              <label>Top-p
                <input type="number" min=".1" max="1" step=".05" value={topP} required disabled={pending || Number(temperature) === 0}
                  onChange={event => onReasoning({ ...reasoning, topP: event.target.value })} />
              </label>
              <label>Max output tokens
                <input type="number" min="32" max="256" step="1" value={maxOutputTokens} required disabled={pending}
                  onChange={event => onReasoning({ ...reasoning, maxOutputTokens: event.target.value })} />
              </label>
            </div>
            <p>Temperature 0 uses deterministic decoding and disables top-p.</p>
          </details>
        </form>
        <p>{packet.included.length} passages sent, {packet.reused.length} reused. {trimmedBytes.toLocaleString()} B of repeated prompt text and {packet.compression.modelSaved.toLocaleString()} B of excerpt prose removed.</p>
        {error ? <p className="brain-error" role="alert">{error}</p> : null}
        {explanation ? <blockquote>
          {explanation.summary}
          <footer>{explanation.model} · Local explanation</footer>
        </blockquote> : null}
      </section>
      {nodes.length ? (
        <section className="lab-map">
          <div className="brain-section-heading">
            <h3><GitMerge size={15} /> Context sharing map</h3>
            <select className="lab-map-filter" aria-label="Filter context map" value={group}
              onChange={event => setGroup(event.target.value as typeof group)}>
              <option value="all">All sources</option><option value="sent">Sent</option><option value="reused">Reused</option>
            </select>
          </div>
          <div className="lab-map-role">{roleTitle}</div>
          {!shown.length && <p>No sources match this filter.</p>}
          <ul>
            {shown.map(({ citation, sent, reused }) => (
              <li key={citation.path}>
                <button type="button" onClick={() => onOpen(citation.path)}>
                  <strong>{citation.title}</strong>
                  <small>{sent && reused ? 'Sent and reused' : sent ? 'Sent' : 'Reused'} · {citation.reasons[0]}</small>
                  <ArrowUpRight size={13} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
