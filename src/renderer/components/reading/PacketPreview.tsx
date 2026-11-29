import { useMemo, useState } from 'react';
import { BookOpen, Code2 } from 'lucide-react';
import { copyText } from '../../lib/clipboard';
import { renderMarkdown } from '../../lib/markdown';
import { useStore } from '../../store/useStore';

export function PacketPreview({ markdown, onOpen }: {
  markdown: string;
  onOpen: (path: string) => void;
}) {
  const [mode, setMode] = useState<'preview' | 'source'>('preview');
  const allPaths = useStore(state => state.tree.files);
  const pushToast = useStore(state => state.pushToast);
  const html = useMemo(() => mode === 'preview' ? renderMarkdown(markdown, {
    sourcePath: '', allPaths, getContent: () => undefined, readOnly: true,
  }) : '', [markdown, allPaths, mode]);

  return (
    <section className="packet-preview" aria-label="Context packet">
      <div className="packet-preview-bar">
        <span>Context packet</span>
        <div className="note-mode-switch" role="group" aria-label="Packet view">
          <button type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>
            <BookOpen size={13} /> Preview
          </button>
          <button type="button" aria-pressed={mode === 'source'} onClick={() => setMode('source')}>
            <Code2 size={13} /> Source
          </button>
        </div>
      </div>
      {mode === 'source'
        ? <textarea className="brain-packet" aria-label="Markdown context packet" readOnly value={markdown} rows={10} />
        : <article className="markdown-body packet-markdown" aria-label="Rendered context packet"
            onClick={event => {
              if (!(event.target instanceof Element)) return;
              const copy = event.target.closest<HTMLElement>('.code-copy');
              if (copy) {
                void copyText(copy.dataset.code ?? '').then(ok => pushToast({
                  kind: ok ? 'success' : 'error',
                  message: ok ? 'Code copied.' : 'Clipboard access was denied.',
                }));
                return;
              }
              const link = event.target.closest<HTMLAnchorElement>('a');
              if (!link) return;
              const target = link.dataset.target ?? link.dataset.vaultPath;
              const file = link.dataset.vaultFile;
              const href = link.getAttribute('href');
              if (target) {
                event.preventDefault();
                onOpen(target);
              } else if (file) {
                event.preventDefault();
                void window.vaultApi.reveal(file);
              } else if (href?.startsWith('#')) {
                event.preventDefault();
                event.currentTarget.querySelector(`#${CSS.escape(href.slice(1))}`)?.scrollIntoView({ block: 'nearest' });
              }
            }}
            dangerouslySetInnerHTML={{ __html: html }} />}
    </section>
  );
}
