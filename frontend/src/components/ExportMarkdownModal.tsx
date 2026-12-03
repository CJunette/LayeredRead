import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Eye, FileCode2, Loader2, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { MarkdownContent } from './MarkdownContent';

interface ExportMarkdownModalProps {
  docId: string;
  docTitle: string;
  mode?: 'reading' | 'notes';
  onClose: () => void;
}

export const ExportMarkdownModal: React.FC<ExportMarkdownModalProps> = ({
  docId,
  docTitle,
  mode = 'reading',
  onClose,
}) => {
  const { lang, t } = useI18n();
  const [markdown, setMarkdown] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'source' | 'preview'>('source');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const fetcher =
      mode === 'notes'
        ? api.fetchExportNotesMarkdown(docId, lang)
        : api.fetchExportMarkdown(docId, lang);
    fetcher
      .then((text) => {
        if (!cancelled) setMarkdown(text);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Export failed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docId, lang, mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleCopy = async () => {
    if (!markdown) return;
    try {
      await navigator.clipboard.writeText(markdown);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = markdown;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    window.location.href =
      mode === 'notes'
        ? api.exportNotesMarkdownUrl(docId, lang)
        : api.exportMarkdownUrl(docId, lang);
  };

  const lineCount = markdown ? markdown.split('\n').length : 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card export-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span>{mode === 'notes' ? t.exportNotesModalTitle : t.exportModalTitle}</span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 400,
                color: 'var(--text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {docTitle}
              {!loading && !error ? ` · ${t.exportStats(markdown.length, lineCount)}` : ''}
            </span>
          </div>

          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="export-modal-toolbar">
          <div className="tab-row" style={{ width: 240 }}>
            <button
              type="button"
              className={`tab-btn ${viewMode === 'source' ? 'active' : ''}`}
              onClick={() => setViewMode('source')}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
            >
              <FileCode2 size={13} />
              {t.tabSource}
            </button>
            <button
              type="button"
              className={`tab-btn ${viewMode === 'preview' ? 'active' : ''}`}
              onClick={() => setViewMode('preview')}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
            >
              <Eye size={13} />
              {t.tabPreview}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={loading || !!error || !markdown}
              onClick={handleDownload}
            >
              <Download size={14} />
              {t.downloadMdBtn}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || !!error || !markdown}
              onClick={handleCopy}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? t.copiedMdBtn : t.copyMdBtn}
            </button>
          </div>
        </div>

        <div className="export-modal-content">
          {loading ? (
            <div className="empty-state">
              <Loader2 size={22} className="spin" style={{ color: 'var(--accent)' }} />
              <span style={{ fontSize: 13 }}>{t.exportLoading}</span>
            </div>
          ) : error ? (
            <div className="error-banner">{error}</div>
          ) : viewMode === 'source' ? (
            <textarea
              className="export-md-textarea"
              value={markdown}
              readOnly
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
            />
          ) : (
            <div className="export-md-preview">
              <MarkdownContent content={markdown} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
