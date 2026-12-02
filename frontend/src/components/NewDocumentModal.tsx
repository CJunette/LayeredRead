import React, { useRef, useState } from 'react';
import { FileUp, Globe, Loader2, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { DocumentFull } from '../types';

interface NewDocumentModalProps {
  defaultPrompt: string;
  onClose: () => void;
  onCreated: (doc: DocumentFull, initialPrompt: string, autoRead: boolean) => void;
}

export const NewDocumentModal: React.FC<NewDocumentModalProps> = ({
  defaultPrompt,
  onClose,
  onCreated,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = useState<'file' | 'url' | 'text'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [url, setUrl] = useState('');
  const [rawTitle, setRawTitle] = useState('');
  const [rawContent, setRawContent] = useState('');
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [autoRead, setAutoRead] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let doc: DocumentFull;
      if (tab === 'file') {
        if (!selectedFile) throw new Error(t.errNoFile);
        doc = await api.uploadPdf(selectedFile);
      } else if (tab === 'url') {
        if (!url.trim()) throw new Error(t.errNoUrl);
        doc = await api.ingestUrl(url.trim());
      } else {
        if (!rawContent.trim()) throw new Error(t.errNoText);
        doc = await api.ingestText(rawContent.trim(), rawTitle.trim());
      }
      onCreated(doc, prompt.trim() || defaultPrompt, autoRead);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>{t.importModalTitle}</span>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div className="tab-row">
              <button
                type="button"
                className={`tab-btn ${tab === 'file' ? 'active' : ''}`}
                onClick={() => setTab('file')}
              >
                {t.tabFile}
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'url' ? 'active' : ''}`}
                onClick={() => setTab('url')}
              >
                {t.tabUrl}
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'text' ? 'active' : ''}`}
                onClick={() => setTab('text')}
              >
                {t.tabText}
              </button>
            </div>

            {tab === 'file' && (
              <div
                className={`dropzone ${dragging ? 'dragging' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) setSelectedFile(file);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf,.html,.htm,.md,.txt"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setSelectedFile(f);
                  }}
                />
                <FileUp size={26} style={{ color: 'var(--accent)', marginBottom: 8 }} />
                {selectedFile ? (
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{selectedFile.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                      {(selectedFile.size / 1024 / 1024).toFixed(2)} MB · {t.changeFileHint}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{t.dropzoneTitle}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                      {t.dropzoneSub}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'url' && (
              <div>
                <label className="field-label">{t.urlLabel}</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Globe size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  <input
                    className="text-input"
                    type="text"
                    placeholder={t.urlPlaceholder}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    autoFocus
                  />
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                  {t.urlHint}
                </div>
              </div>
            )}

            {tab === 'text' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <label className="field-label">{t.pasteTitleLabel}</label>
                  <input
                    className="text-input"
                    type="text"
                    placeholder={t.pasteTitlePlaceholder}
                    value={rawTitle}
                    onChange={(e) => setRawTitle(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label">{t.pasteBodyLabel}</label>
                  <textarea
                    className="text-area"
                    rows={6}
                    placeholder={t.pasteBodyPlaceholder}
                    value={rawContent}
                    onChange={(e) => setRawContent(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>
            )}

            <div>
              <label className="field-label">{t.initialPromptLabel}</label>
              <textarea
                className="text-area"
                rows={5}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoRead}
                onChange={(e) => setAutoRead(e.target.checked)}
              />
              <span>{t.autoReadCheck}</span>
            </label>

            {error && <div className="error-banner">{error}</div>}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose} disabled={loading}>
              {t.cancelBtn}
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 size={14} className="spin" />
                  {t.importingBtn}
                </>
              ) : (
                t.importSubmitBtn
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
