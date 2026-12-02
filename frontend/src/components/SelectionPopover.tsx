import React, { useEffect, useRef, useState } from 'react';
import { CornerDownRight, X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { PendingBranchSelection } from '../types';

interface SelectionPopoverProps {
  selection: PendingBranchSelection;
  onSubmit: (question: string) => void;
  onCancel: () => void;
}

export const SelectionPopover: React.FC<SelectionPopoverProps> = ({
  selection,
  onSubmit,
  onCancel,
}) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [question, setQuestion] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setExpanded(false);
    setQuestion('');
  }, [selection]);

  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus();
    }
  }, [expanded]);

  useEffect(() => {
    if (expanded) return;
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
  }, [expanded, onCancel]);

  useEffect(() => {
    if (!expanded) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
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
  }, [expanded, onCancel]);

  const handleConfirm = () => {
    const q = question.trim();
    if (!q) return;
    onSubmit(q);
  };

  if (!expanded) {
    const pillLeft = Math.min(Math.max(84, selection.anchorX), window.innerWidth - 84);
    const pillTop = Math.max(60, selection.anchorY - 10);

    return (
      <div ref={popRef} className="selection-pill-wrap" style={{ left: pillLeft, top: pillTop }}>
        <button
          type="button"
          className="selection-pill-btn"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(true);
          }}
          title={t.pillTitle}
        >
          <CornerDownRight size={13} />
          <span>{t.pillBtn}</span>
        </button>
      </div>
    );
  }

  const dialogLeft = Math.min(Math.max(12, selection.anchorX - 170), window.innerWidth - 356);
  const preferAbove = selection.anchorY > 250;
  const dialogTop = preferAbove
    ? Math.max(60, selection.anchorY - 205)
    : Math.min(window.innerHeight - 215, Math.max(60, selection.anchorY + 28));

  return (
    <div ref={popRef} className="selection-popover" style={{ left: dialogLeft, top: dialogTop }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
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
          <CornerDownRight size={13} style={{ color: 'var(--accent)' }} />
          {selection.sourceKind === 'pdf'
            ? t.popPdfHeader(selection.quoteMeta?.page || '?')
            : t.popMsgHeader}
        </span>
        <button className="btn btn-icon btn-ghost" style={{ width: 22, height: 22 }} onClick={onCancel}>
          <X size={13} />
        </button>
      </div>

      <div className="selection-popover-quote">“{selection.quoteText}”</div>

      <textarea
        ref={inputRef}
        className="chat-textarea"
        rows={2}
        placeholder={t.popPlaceholder}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            handleConfirm();
          }
        }}
      />

      <div className="selection-popover-actions">
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.popHint}</span>
        <button
          className="btn btn-primary"
          style={{ height: 28, fontSize: 12 }}
          disabled={!question.trim()}
          onClick={handleConfirm}
        >
          {t.popSubmit}
        </button>
      </div>
    </div>
  );
};
