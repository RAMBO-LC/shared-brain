import { useState } from 'react';
import { ArrowUpRight, GitMerge, Sparkles } from 'lucide-react';
import type { BrainCitation, BrainExplanation, BrainPacket } from '@shared/brain';

export function PromptLab({ packet, original, roleTitle, onOpen }: {
  packet: BrainPacket;
  original: string;
  roleTitle: string;
  onOpen: (path: string) => void;
}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [explanation, setExplanation] = useState<BrainExplanation>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const paths = new Map<string, { citation: BrainCitation; sent: boolean }>();
  for (const citation of packet.included) {
    if (!paths.has(citation.path)) paths.set(citation.path, { citation, sent: true });
  }
  for (const citation of packet.reused) {
    if (!paths.has(citation.path)) paths.set(citation.path, { citation, sent: false });
  }
  const nodes = [...paths.values()].slice(0, 6);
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
        sources: nodes.map(({ citation, sent }) => (sent ? 'Sent: ' : 'Reused: ') + citation.title.slice(0, 150)),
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
    <div className="prompt-lab">
      <div className="lab-switch" aria-label="Compare prompts">
        <button type="button" aria-pressed={!showOriginal} onClick={() => setShowOriginal(false)}>Prepared packet</button>
        <button type="button" aria-pressed={showOriginal} onClick={() => setShowOriginal(true)}>Original prompt</button>
      </div>
      <textarea className="brain-packet" aria-label={showOriginal ? 'Original prompt' : 'Markdown context packet'}
        readOnly value={showOriginal ? original : packet.markdown} rows={8} />
      <section className="lab-explain">
        <div className="brain-section-heading">
          <h3><Sparkles size={15} /> Why it changed</h3>
          <button type="button" className="button ghost sm" disabled={pending || Boolean(explanation)}
            onClick={() => void explain()}>{pending ? 'Running Qwen…' : 'Explain with local model'}</button>
        </div>
        <p>{packet.included.length} passages sent, {packet.reused.length} reused. {trimmedBytes.toLocaleString()} B of repeated prompt text and {packet.compression.modelSaved.toLocaleString()} B of excerpt prose removed.</p>
        {error ? <p className="brain-error" role="alert">{error}</p> : null}
        {explanation ? <blockquote>
          {explanation.summary}
          <footer>{explanation.model} · Local explanation</footer>
        </blockquote> : null}
      </section>
      {nodes.length ? (
        <section className="lab-map">
          <h3><GitMerge size={15} /> Context sharing map</h3>
          <div className="lab-map-role">{roleTitle}</div>
          <ul>
            {nodes.map(({ citation, sent }) => (
              <li key={citation.path}>
                <button type="button" onClick={() => onOpen(citation.path)}>
                  <strong>{citation.title}</strong>
                  <small>{sent ? 'Sent' : 'Reused'} · {citation.reasons[0]}</small>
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
