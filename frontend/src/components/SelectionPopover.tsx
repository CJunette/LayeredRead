import React, { useEffect, useRef, useState } from 'react';
import { CornerDownRight, X } from 'lucide-react';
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
  const [expanded, setExpanded] = useState(false);
  const [question, setQuestion] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  // Reset to compact pill whenever the user makes a new selection
  useEffect(() => {
    setExpanded(false);
    setQuestion('');
  }, [selection]);

  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus();
    }
  }, [expanded]);

  // While showing the compact pill, dismiss automatically if user clears/changes selection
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

  // Once expanded into the ask dialog, dismiss on click-outside or Escape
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
    // Compact floating pill positioned right ABOVE the top of the selection
    const pillLeft = Math.min(Math.max(72, selection.anchorX), window.innerWidth - 72);
    const pillTop = Math.max(60, selection.anchorY - 10);

    return (
      <div
        ref={popRef}
        className="selection-pill-wrap"
        style={{ left: pillLeft, top: pillTop }}
      >
        <button
          type="button"
          className="selection-pill-btn"
          onMouseDown={(e) => {
            // Keep browser selection intact until we open the dialog
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(true);
          }}
          title="针对所选文字展开下一层级追问"
        >
          <CornerDownRight size={13} />
          <span>展开追问</span>
        </button>
      </div>
    );
  }

  // Expanded input dialog cleanly clamped inside viewport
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
            ? `标注 PDF 第 ${selection.quoteMeta?.page || '?'} 页并开启扩展窗口`
            : '针对选中内容开启下一层扩展窗口'}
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
        placeholder="输入你想进一步追问或没读懂的问题... (⌘+Enter / Ctrl+Enter 发送)"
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
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Esc 取消 · ⌘/Ctrl+Enter 发送</span>
        <button
          className="btn btn-primary"
          style={{ height: 28, fontSize: 12 }}
          disabled={!question.trim()}
          onClick={handleConfirm}
        >
          开启扩展追问
        </button>
      </div>
    </div>
  );
};
