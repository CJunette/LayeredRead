import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Download,
  GripHorizontal,
  Plus,
  Quote,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { DocumentNote, NoteCitation, TreeNode } from '../types';
import { recoverCleanQuoteDisplay } from '../utils/selection';
import { MarkdownContent } from './MarkdownContent';

interface NoteFloatingWindowProps {
  notes: DocumentNote[];
  activeNoteId: string | null;
  allNodes: TreeNode[];
  activeCitationId: string | null;
  onSelectNote: (noteId: string) => void;
  onCreateBlankNote: () => void;
  onUpdateNote: (noteId: string, payload: { title?: string; content?: string }) => Promise<void> | void;
  onDeleteNote: (noteId: string) => void;
  onDeleteCitation: (citationId: string) => void;
  onJumpToCitation: (citation: NoteCitation) => void;
  onExportNotes: () => void;
  onClose: () => void;
}

export const NoteFloatingWindow: React.FC<NoteFloatingWindowProps> = ({
  notes,
  activeNoteId,
  allNodes,
  activeCitationId,
  onSelectNote,
  onCreateBlankNote,
  onUpdateNote,
  onDeleteNote,
  onDeleteCitation,
  onJumpToCitation,
  onExportNotes,
  onClose,
}) => {
  const { t } = useI18n();

  const activeNote = useMemo(() => {
    if (!notes.length) return null;
    return notes.find((n) => n.id === activeNoteId) || notes[0];
  }, [notes, activeNoteId]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, TreeNode>();
    for (const n of allNodes) m.set(n.id, n);
    return m;
  }, [allNodes]);

  const msgContentMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of allNodes) {
      for (const msg of n.messages) {
        m.set(msg.id, msg.content);
      }
    }
    return m;
  }, [allNodes]);

  // Floating position (default bottom-right, comfortably clear of topbar)
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    const w = 436;
    const h = 540;
    const x = Math.max(16, (typeof window !== 'undefined' ? window.innerWidth : 1280) - w - 24);
    const y = Math.max(66, (typeof window !== 'undefined' ? window.innerHeight : 800) - h - 24);
    return { x, y };
  });

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const winRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Draft editing + auto-save state
  const [draftTitle, setDraftTitle] = useState(activeNote?.title ?? '');
  const [draftContent, setDraftContent] = useState(activeNote?.content ?? '');
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  const dirtyRef = useRef<{ noteId: string; title: string; content: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onUpdateNoteRef = useRef(onUpdateNote);
  onUpdateNoteRef.current = onUpdateNote;

  const flushSave = useCallback((): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = dirtyRef.current;
    if (!pending) return Promise.resolve();
    dirtyRef.current = null;
    setSaveState('saving');
    return Promise.resolve(
      onUpdateNoteRef.current(pending.noteId, {
        title: pending.title.trim() || t.noteUntitled,
        content: pending.content,
      })
    ).finally(() => {
      if (!dirtyRef.current) setSaveState('saved');
    });
  }, [t.noteUntitled]);

  // Sync draft when switching active note
  const prevNoteIdRef = useRef<string | null>(activeNote?.id ?? null);
  useEffect(() => {
    const nextId = activeNote?.id ?? null;
    if (prevNoteIdRef.current !== nextId) {
      flushSave();
      prevNoteIdRef.current = nextId;
      setDraftTitle(activeNote?.title ?? '');
      setDraftContent(activeNote?.content ?? '');
      setSaveState('saved');
    }
  }, [activeNote?.id, activeNote?.title, activeNote?.content, flushSave]);

  // Flush pending edits on unmount
  useEffect(() => {
    return () => {
      flushSave();
    };
  }, [flushSave]);

  // Auto-fit note title textarea height to content (up to 112px, then scroll)
  const syncTitleHeight = useCallback(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxH = 112;
    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
  }, []);

  useEffect(() => {
    syncTitleHeight();
  }, [draftTitle, activeNote?.id, syncTitleHeight]);

  useEffect(() => {
    const win = winRef.current;
    if (!win || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncTitleHeight());
    ro.observe(win);
    return () => ro.disconnect();
  }, [syncTitleHeight]);

  const scheduleSave = (noteId: string, nextTitle: string, nextContent: string) => {
    dirtyRef.current = { noteId, title: nextTitle, content: nextContent };
    setSaveState('saving');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      flushSave();
    }, 550);
  };

  // Dragging handlers (iframe-safe)
  useEffect(() => {
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.classList.remove('is-dragging-ui');
      document.body.style.userSelect = '';
    };

    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if ((e.buttons & 1) === 0) {
        onUp();
        return;
      }
      const winW = winRef.current?.offsetWidth || 436;
      const maxX = Math.max(12, window.innerWidth - Math.min(winW, 180));
      const maxY = Math.max(66, window.innerHeight - 80);
      const nextX = Math.min(Math.max(8, drag.origX + (e.clientX - drag.startX)), maxX);
      const nextY = Math.min(Math.max(58, drag.origY + (e.clientY - drag.startY)), maxY);
      setPos({ x: nextX, y: nextY });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      document.body.classList.remove('is-dragging-ui');
    };
  }, []);

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, select, input, option')) return;
    e.preventDefault();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
    document.body.classList.add('is-dragging-ui');
    document.body.style.userSelect = 'none';
  };

  const formatCitationSource = (cit: NoteCitation): string => {
    if (cit.source_kind === 'pdf') {
      return t.noteWinSrcPdf(cit.quote_meta?.page || '?');
    }
    const node = cit.node_id ? nodeMap.get(cit.node_id) : undefined;
    if (!node || node.depth === 0) {
      return t.noteWinSrcRoot;
    }
    return t.noteWinSrcBranch(node.depth, node.title);
  };

  return (
    <aside
      ref={winRef}
      className="note-float-window"
      style={{ left: pos.x, top: pos.y }}
      aria-label={t.notesBtn}
    >
      <div className="note-float-header" onMouseDown={handleHeaderMouseDown}>
        <div className="note-float-header-left">
          <GripHorizontal size={14} className="note-drag-grip" />
          <StickyNote size={14} style={{ color: '#059669', flexShrink: 0 }} />
          {notes.length > 0 && activeNote ? (
            <select
              className="note-switcher-select"
              value={activeNote.id}
              onChange={(e) => {
                flushSave();
                onSelectNote(e.target.value);
              }}
              aria-label="Select note"
            >
              {notes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title} ({n.citations.length})
                </option>
              ))}
            </select>
          ) : (
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-main)' }}>
              {t.notesBtn}
            </span>
          )}
        </div>

        <div className="note-float-header-actions">
          {notes.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 26, padding: '0 7px', fontSize: 11.5, color: '#047857' }}
              title={t.exportNotesBtnTitle}
              onClick={() => {
                flushSave().finally(() => onExportNotes());
              }}
            >
              <Download size={13} />
              {t.exportNotesBtn}
            </button>
          )}

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            style={{ width: 26, height: 26 }}
            title={t.noteWinNewTip}
            onClick={() => {
              flushSave();
              onCreateBlankNote();
            }}
          >
            <Plus size={14} />
          </button>

          {activeNote && (
            <button
              type="button"
              className="btn btn-icon btn-danger-ghost"
              style={{ width: 26, height: 26 }}
              title={t.noteWinDeleteTip}
              onClick={() => {
                if (window.confirm(t.noteWinConfirmDelete)) {
                  dirtyRef.current = null;
                  if (timerRef.current) clearTimeout(timerRef.current);
                  onDeleteNote(activeNote.id);
                }
              }}
            >
              <Trash2 size={13} />
            </button>
          )}

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            style={{ width: 26, height: 26 }}
            title={t.noteWinCloseTip}
            onClick={() => {
              flushSave();
              onClose();
            }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {!activeNote ? (
        <div className="note-float-empty">
          <div className="note-float-empty-icon">
            <StickyNote size={22} />
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-main)' }}>
            {t.noteWinEmptyTitle}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t.noteWinEmptyDesc}
          </div>
          <button
            type="button"
            className="btn btn-emerald"
            style={{ marginTop: 4 }}
            onClick={onCreateBlankNote}
          >
            <Plus size={14} />
            {t.noteWinCreateBlank}
          </button>
        </div>
      ) : (
        <div className="note-float-body">
          <div className="note-title-row">
            <textarea
              ref={titleInputRef}
              rows={1}
              className="note-title-input"
              placeholder={t.noteWinTitlePlaceholder}
              value={draftTitle}
              onChange={(e) => {
                const v = e.target.value.replace(/\r?\n/g, ' ');
                setDraftTitle(v);
                scheduleSave(activeNote.id, v, draftContent);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  flushSave();
                  bodyTextareaRef.current?.focus();
                }
              }}
              onBlur={flushSave}
            />
            <span className={`note-save-badge ${saveState}`}>
              {saveState === 'saved' ? (
                <>
                  <Check size={11} />
                  {t.noteWinSaved}
                </>
              ) : (
                t.noteWinSaving
              )}
            </span>
          </div>

          <div className="note-citations-section">
            <div className="note-citations-header">
              <Quote size={12} style={{ color: '#059669' }} />
              <span>{t.noteWinCitationsHeader(activeNote.citations.length)}</span>
            </div>

            {activeNote.citations.length === 0 ? (
              <div className="note-citations-empty">{t.noteWinNoCitations}</div>
            ) : (
              <div className="note-citations-list">
                {activeNote.citations.map((cit, idx) => (
                  <div
                    key={cit.id}
                    className={`note-citation-card ${activeCitationId === cit.id ? 'active' : ''}`}
                    role="button"
                    tabIndex={0}
                    title={t.noteWinJumpTip}
                    onClick={() => onJumpToCitation(cit)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onJumpToCitation(cit);
                      }
                    }}
                  >
                    <div className="note-citation-top">
                      <span className="note-citation-idx">[{idx + 1}]</span>
                      <span className="note-citation-src">{formatCitationSource(cit)}</span>
                      <span className="note-citation-jump">
                        <ArrowUpRight size={12} />
                      </span>
                      <button
                        type="button"
                        className="note-citation-del"
                        title={t.noteWinRemoveCitTip}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCitation(cit.id);
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                    <div className="note-citation-quote">
                      <MarkdownContent
                        content={recoverCleanQuoteDisplay(
                          cit.quote_text,
                          cit.message_id ? msgContentMap.get(cit.message_id) : null
                        )}
                        className="note-citation-md"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="note-editor-section">
            <textarea
              ref={bodyTextareaRef}
              className="note-body-textarea"
              placeholder={t.noteWinBodyPlaceholder}
              value={draftContent}
              onChange={(e) => {
                const v = e.target.value;
                setDraftContent(v);
                scheduleSave(activeNote.id, draftTitle, v);
              }}
              onBlur={flushSave}
            />
          </div>
        </div>
      )}
    </aside>
  );
};
