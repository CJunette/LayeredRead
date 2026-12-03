import React, { useEffect, useRef, useState } from 'react';
import { CornerDownRight, GripHorizontal, Plus, StickyNote, X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { DocumentNote, PendingBranchSelection } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface SelectionPopoverProps {
  selection: PendingBranchSelection;
  notes: DocumentNote[];
  onSubmitBranch: (question: string) => void;
  onCreateNote: (title: string) => void;
  onAppendToNote: (noteId: string) => void;
  onCancel: () => void;
}

export const SelectionPopover: React.FC<SelectionPopoverProps> = ({
  selection,
  notes,
  onSubmitBranch,
  onCreateNote,
  onAppendToNote,
  onCancel,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<'pill' | 'branch' | 'note'>('pill');
  const [question, setQuestion] = useState('');
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [customPos, setCustomPos] = useState<{ x: number; y: number } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const lastCompositionEndRef = useRef(0);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    setMode('pill');
    setQuestion('');
    setNewNoteTitle('');
    setCustomPos(null);
  }, [selection]);

  useEffect(() => {
    setCustomPos(null);
    if (mode === 'branch') {
      inputRef.current?.focus();
    } else if (mode === 'note') {
      noteInputRef.current?.focus();
    }
  }, [mode]);

  useEffect(() => {
    const el = noteInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxH = 92;
    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
  }, [newNoteTitle, mode]);

  // Smooth iframe-safe dragging for the expanded branch / note popover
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
      const w = popRef.current?.offsetWidth || 350;
      const h = popRef.current?.offsetHeight || 200;
      const maxX = Math.max(8, window.innerWidth - Math.min(w, 160));
      const maxY = Math.max(56, window.innerHeight - Math.min(h, 80));
      const nextX = Math.min(Math.max(8, drag.origX + (e.clientX - drag.startX)), maxX);
      const nextY = Math.min(Math.max(56, drag.origY + (e.clientY - drag.startY)), maxY);
      setCustomPos({ x: nextX, y: nextY });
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

  const handleHeaderMouseDown = (defaultLeft: number, defaultTop: number, e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    e.preventDefault();
    const curX = customPos ? customPos.x : defaultLeft;
    const curY = customPos ? customPos.y : defaultTop;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: curX,
      origY: curY,
    };
    document.body.classList.add('is-dragging-ui');
    document.body.style.userSelect = 'none';
  };

  useEffect(() => {
    if (mode !== 'pill') return;
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        onCancel();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [mode, onCancel]);

  useEffect(() => {
    if (mode === 'pill') return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Never close while IME is composing or right after compositionend (macOS/third-party IMEs)
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        composingRef.current ||
        Date.now() - lastCompositionEndRef.current < 300
      ) {
        return;
      }
      // Never forcibly close the popover when the user is actively typing in an input/textarea
      const targetEl = (e.target as HTMLElement | null) || (document.activeElement as HTMLElement | null);
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || targetEl?.isContentEditable) {
        return;
      }
      onCancel();
    };
    const timer = setTimeout(() => {
      window.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('keydown', handleEsc);
    }, 30);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [mode, onCancel]);

  const handleConfirmBranch = () => {
    const q = question.trim();
    if (!q) return;
    onSubmitBranch(q);
  };

  const handleConfirmNewNote = () => {
    onCreateNote(newNoteTitle.trim());
  };

  if (mode === 'pill') {
    const pillLeft = Math.min(Math.max(132, selection.anchorX), window.innerWidth - 132);
    const pillTop = Math.max(60, selection.anchorY - 10);

    return (
      <div ref={popRef} className="selection-pill-wrap" style={{ left: pillLeft, top: pillTop }}>
        <div className="selection-pill-group">
          <button
            type="button"
            className="selection-pill-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              setMode('branch');
            }}
            title={t.pillTitle}
          >
            <CornerDownRight size={13} />
            <span>{t.pillBtn}</span>
          </button>
          <span className="selection-pill-divider" aria-hidden="true" />
          <button
            type="button"
            className="selection-pill-btn note-action"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              setMode('note');
            }}
            title={t.pillNoteTitle}
          >
            <StickyNote size={13} />
            <span>{t.pillNoteBtn}</span>
          </button>
        </div>
      </div>
    );
  }

  const defaultLeft = Math.min(Math.max(12, selection.anchorX - 175), window.innerWidth - 368);

  if (mode === 'note') {
    const estimatedHeight = notes.length > 0 ? Math.min(340, 185 + notes.length * 40) : 175;
    const preferAbove = selection.anchorY > estimatedHeight + 68;
    const defaultTop = preferAbove
      ? Math.max(60, selection.anchorY - estimatedHeight - 10)
      : Math.min(window.innerHeight - estimatedHeight - 16, Math.max(60, selection.anchorY + 28));
    const dialogLeft = customPos ? customPos.x : defaultLeft;
    const dialogTop = customPos ? customPos.y : defaultTop;

    return (
      <div ref={popRef} className="selection-popover selection-note-popover" style={{ left: dialogLeft, top: dialogTop }}>
        <div
          className="selection-popover-header"
          onMouseDown={(e) => handleHeaderMouseDown(defaultLeft, defaultTop, e)}
        >
          <span
            style={{
              fontSize: 12.5,
              fontWeight: 600,
              color: '#065f46',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <GripHorizontal size={13} style={{ color: '#6ee7b7', flexShrink: 0 }} />
            <StickyNote size={14} style={{ color: '#059669' }} />
            {t.notePickHeader}
          </span>
          <button className="btn btn-icon btn-ghost" style={{ width: 22, height: 22 }} onClick={onCancel}>
            <X size={13} />
          </button>
        </div>

        <div className="selection-popover-quote note-mode">
          <MarkdownContent content={selection.quoteText} className="popover-quote-md" />
        </div>

        <div className="note-create-row">
          <textarea
            ref={noteInputRef}
            rows={1}
            className="text-input note-create-textarea"
            placeholder={t.noteNewPlaceholder}
            value={newNoteTitle}
            onChange={(e) => setNewNoteTitle(e.target.value.replace(/\r?\n/g, ' '))}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
              lastCompositionEndRef.current = Date.now();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                return;
              }
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                !composingRef.current &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                handleConfirmNewNote();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-emerald"
            style={{ height: 32, padding: '0 10px', fontSize: 12, flexShrink: 0 }}
            onClick={handleConfirmNewNote}
          >
            <Plus size={13} />
            {t.noteNewCreateBtn}
          </button>
        </div>

        {notes.length > 0 && (
          <div className="note-existing-section">
            <div className="note-existing-label">{t.noteExistingLabel}</div>
            <div className="note-existing-list">
              {notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className="note-existing-item"
                  onClick={() => onAppendToNote(n.id)}
                >
                  <StickyNote size={13} style={{ color: '#059669', flexShrink: 0 }} />
                  <span className="note-existing-title" title={n.title}>
                    {n.title}
                  </span>
                  <span className="note-existing-meta">{t.noteCitationCount(n.citations.length)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const preferAbove = selection.anchorY > 250;
  const defaultTop = preferAbove
    ? Math.max(60, selection.anchorY - 205)
    : Math.min(window.innerHeight - 215, Math.max(60, selection.anchorY + 28));
  const dialogLeft = customPos ? customPos.x : defaultLeft;
  const dialogTop = customPos ? customPos.y : defaultTop;

  return (
    <div ref={popRef} className="selection-popover" style={{ left: dialogLeft, top: dialogTop }}>
      <div
        className="selection-popover-header"
        onMouseDown={(e) => handleHeaderMouseDown(defaultLeft, defaultTop, e)}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <GripHorizontal size={13} style={{ color: 'var(--border-strong)', flexShrink: 0 }} />
          <CornerDownRight size={13} style={{ color: 'var(--accent)' }} />
          {selection.sourceKind === 'pdf'
            ? t.popPdfHeader(selection.quoteMeta?.page || '?')
            : t.popMsgHeader}
        </span>
        <button className="btn btn-icon btn-ghost" style={{ width: 22, height: 22 }} onClick={onCancel}>
          <X size={13} />
        </button>
      </div>

      <div className="selection-popover-quote">
        <MarkdownContent content={selection.quoteText} className="popover-quote-md" />
      </div>

      <textarea
        ref={inputRef}
        className="chat-textarea"
        rows={2}
        placeholder={t.popPlaceholder}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
          lastCompositionEndRef.current = Date.now();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            return;
          }
          if (
            e.key === 'Enter' &&
            (e.metaKey || e.ctrlKey) &&
            !e.nativeEvent.isComposing &&
            !composingRef.current &&
            e.keyCode !== 229
          ) {
            e.preventDefault();
            handleConfirmBranch();
          }
        }}
      />

      <div className="selection-popover-actions">
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.popHint}</span>
        <button
          className="btn btn-primary"
          style={{ height: 28, fontSize: 12 }}
          disabled={!question.trim()}
          onClick={handleConfirmBranch}
        >
          {t.popSubmit}
        </button>
      </div>
    </div>
  );
};
