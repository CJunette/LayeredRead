import React, { useEffect, useRef, useState } from 'react';
import { FileText, FileUp, Globe, Loader2, RotateCcw, StickyNote, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { DocumentFull } from '../types';

interface NewDocumentModalProps {
  defaultPrompt: string;
  currentDocId?: string | null;
  currentDocTitle?: string | null;
  onClose: () => void;
  onCreated: (doc: DocumentFull, initialPrompt: string, autoRead: boolean, jointReading: boolean, libraryId: string) => void;
  onNotesImported?: (updatedDoc: DocumentFull) => void;
}

export const NewDocumentModal: React.FC<NewDocumentModalProps> = ({
  defaultPrompt,
  currentDocId = null,
  currentDocTitle = null,
  onClose,
  onCreated,
  onNotesImported,
}) => {
  const { t, lang } = useI18n();
  const [jointReading, setJointReading] = useState(false);
  const [libraryId, setLibraryId] = useState('');
  const [libraries, setLibraries] = useState<{id:string;name:string;system_unfiled:boolean}[]>([]);
  const [libraryError, setLibraryError] = useState(false);
  useEffect(() => { api.listLibraries().then(setLibraries).catch(() => setLibraryError(true)); }, []);
  const [tab, setTab] = useState<'file' | 'url' | 'text' | 'restore'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [url, setUrl] = useState('');
  const [rawTitle, setRawTitle] = useState('');
  const [rawContent, setRawContent] = useState('');
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [autoRead, setAutoRead] = useState(true);

  // Restore MD tab state
  const [readingMdFile, setReadingMdFile] = useState<File | null>(null);
  const [notesMdFile, setNotesMdFile] = useState<File | null>(null);
  const [restorePdfFile, setRestorePdfFile] = useState<File | null>(null);
  const [refetchSource, setRefetchSource] = useState(true);
  const [draggingMd, setDraggingMd] = useState(false);
  const [importingNotesOnly, setImportingNotesOnly] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const readingMdInputRef = useRef<HTMLInputElement>(null);
  const notesMdInputRef = useRef<HTMLInputElement>(null);
  const restorePdfInputRef = useRef<HTMLInputElement>(null);
  const notesOnlyInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let doc: DocumentFull;
      if (tab === 'file') {
        if (!selectedFile) throw new Error(t.errNoFile);
        doc = await api.uploadPdf(selectedFile);
        onCreated(doc, prompt.trim() || defaultPrompt, autoRead, jointReading, libraryId);
      } else if (tab === 'url') {
        if (!url.trim()) throw new Error(t.errNoUrl);
        doc = await api.ingestUrl(url.trim());
        onCreated(doc, prompt.trim() || defaultPrompt, autoRead, jointReading, libraryId);
      } else if (tab === 'text') {
        if (!rawContent.trim()) throw new Error(t.errNoText);
        doc = await api.ingestText(rawContent.trim(), rawTitle.trim());
        onCreated(doc, prompt.trim() || defaultPrompt, autoRead, jointReading, libraryId);
      } else {
        if (!readingMdFile) throw new Error(t.errNoRestoreMd);
        doc = await api.importMarkdown({
          readingMd: readingMdFile,
          notesMd: notesMdFile,
          pdfFile: restorePdfFile,
          refetchSource,
        });
        onCreated(doc, '', false, jointReading, libraryId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  const handleImportNotesOnly = async (file: File) => {
    if (!currentDocId) return;
    setError(null);
    setImportingNotesOnly(true);
    try {
      const updated = await api.importNotesMarkdown(currentDocId, file);
      onNotesImported?.(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import notes failed');
    } finally {
      setImportingNotesOnly(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 580 }} onClick={(e) => e.stopPropagation()}>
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
                onClick={() => {
                  setTab('file');
                  setError(null);
                }}
              >
                {t.tabFile}
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'url' ? 'active' : ''}`}
                onClick={() => {
                  setTab('url');
                  setError(null);
                }}
              >
                {t.tabUrl}
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'text' ? 'active' : ''}`}
                onClick={() => {
                  setTab('text');
                  setError(null);
                }}
              >
                {t.tabText}
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'restore' ? 'active' : ''}`}
                onClick={() => {
                  setTab('restore');
                  setError(null);
                }}
              >
                {t.tabRestore}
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

            {tab === 'restore' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                <div>
                  <label className="field-label">{t.restoreMdLabel}</label>
                  <div
                    className={`dropzone ${draggingMd ? 'dragging' : ''}`}
                    style={{ padding: '16px 14px' }}
                    onClick={() => readingMdInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDraggingMd(true);
                    }}
                    onDragLeave={() => setDraggingMd(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDraggingMd(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) setReadingMdFile(file);
                    }}
                  >
                    <input
                      ref={readingMdInputRef}
                      type="file"
                      accept=".md,.markdown,text/markdown,text/plain"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setReadingMdFile(f);
                      }}
                    />
                    <RotateCcw size={20} style={{ color: 'var(--accent)', marginBottom: 4 }} />
                    {readingMdFile ? (
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {readingMdFile.name}{' '}
                        <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                          ({(readingMdFile.size / 1024).toFixed(1)} KB)
                        </span>
                      </div>
                    ) : (
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        {t.restoreMdPlaceholder}
                      </div>
                    )}
                  </div>
                </div>

                {/* Optional companion Annotated Notes .md */}
                <div>
                  <label className="field-label">{t.restoreNotesLabel}</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      ref={notesMdInputRef}
                      type="file"
                      accept=".md,.markdown,text/markdown,text/plain"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setNotesMdFile(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{ flex: 1, justifyContent: 'flex-start', color: notesMdFile ? 'var(--text-main)' : 'var(--text-muted)' }}
                      onClick={() => notesMdInputRef.current?.click()}
                    >
                      <StickyNote size={14} style={{ color: '#059669' }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {notesMdFile ? notesMdFile.name : t.restoreNotesPlaceholder}
                      </span>
                    </button>
                    {notesMdFile && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => setNotesMdFile(null)}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Optional original local PDF */}
                <div>
                  <label className="field-label">{t.restorePdfLabel}</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      ref={restorePdfInputRef}
                      type="file"
                      accept="application/pdf,.pdf"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setRestorePdfFile(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{ flex: 1, justifyContent: 'flex-start', color: restorePdfFile ? 'var(--text-main)' : 'var(--text-muted)' }}
                      onClick={() => restorePdfInputRef.current?.click()}
                    >
                      <FileText size={14} style={{ color: 'var(--accent)' }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {restorePdfFile ? restorePdfFile.name : t.restorePdfPlaceholder}
                      </span>
                    </button>
                    {restorePdfFile && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => setRestorePdfFile(null)}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={refetchSource}
                    onChange={(e) => setRefetchSource(e.target.checked)}
                  />
                  <span>{t.restoreRefetchCheck}</span>
                </label>

                {currentDocId && onNotesImported && (
                  <div
                    style={{
                      marginTop: 4,
                      padding: '10px 12px',
                      borderRadius: 9,
                      background: '#f0fdf9',
                      border: '1px solid #a7f3d0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div style={{ fontSize: 12, color: '#065f46' }}>
                      {t.restoreOnlyNotesDivider}
                      {currentDocTitle ? `「${currentDocTitle.slice(0, 36)}${currentDocTitle.length > 36 ? '…' : ''}」` : ''}
                    </div>
                    <div>
                      <input
                        ref={notesOnlyInputRef}
                        type="file"
                        accept=".md,.markdown,text/markdown,text/plain"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) handleImportNotesOnly(f);
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-emerald-soft"
                        style={{ height: 30, fontSize: 12 }}
                        disabled={importingNotesOnly || loading}
                        onClick={() => notesOnlyInputRef.current?.click()}
                      >
                        {importingNotesOnly ? <Loader2 size={13} className="spin" /> : <StickyNote size={13} />}
                        {t.restoreOnlyNotesBtn}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="field-label">{lang === 'zh' ? '归入阅读库（可选）' : 'Reading library (optional)'}</label>
              <select className="text-input" value={libraryId} onChange={e=>setLibraryId(e.target.value)}>
                <option value="">{lang === 'zh' ? '未归档阅读' : 'Unfiled'}</option>
                {libraries.filter(l=>!l.system_unfiled).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              {libraryError && <small>{lang === 'zh' ? '读取阅读库失败，请稍后再试。' : 'Could not load libraries.'}</small>}
            </div>
            <label style={{display:'flex',alignItems:'center',gap:8,fontSize:13}}><input type="checkbox" checked={jointReading} onChange={e=>setJointReading(e.target.checked)} />{lang === 'zh' ? '为这篇文章开启联合阅读' : 'Enable joint reading for this paper'}</label>
            <small style={{color:'var(--text-muted)'}}>{lang === 'zh' ? '选择阅读库后，首次自动阅读也会检索该库的相关资料；未归档阅读不会关联其他未归档文章。' : 'Select a library to include its related material in the first automatic reading. Unfiled readings are not combined.'}</small>
            {tab !== 'restore' && (
              <>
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
              </>
            )}

            {error && <div className="error-banner">{error}</div>}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose} disabled={loading || importingNotesOnly}>
              {t.cancelBtn}
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading || importingNotesOnly}>
              {loading ? (
                <>
                  <Loader2 size={14} className="spin" />
                  {t.importingBtn}
                </>
              ) : tab === 'restore' ? (
                t.restoreSubmitBtn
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
