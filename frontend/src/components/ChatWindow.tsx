import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, CornerDownRight, Pencil, RotateCcw, Send, Sparkles, Square } from 'lucide-react';
import { useI18n } from '../i18n';
import type { DocumentNote, PendingBranchSelection, TreeNode } from '../types';
import { computeNormalizedOffsetsForRange, extractCleanSelectionText } from '../utils/selection';
import { MarkdownContent, type NoteCitationWithTitle } from './MarkdownContent';

export interface JumpToMessageTarget {
  nodeId: string;
  messageId: string;
  citationId?: string;
  seq: number;
}

interface ChatWindowProps {
  node: TreeNode;
  allNodes: TreeNode[];
  allNotes?: DocumentNote[];
  focusedNodeId?: string | null;
  activeCitationId?: string | null;
  jumpToMessage?: JumpToMessageTarget | null;
  streamingText: string | null;
  errorText: string | null;
  placeholder: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  onSendMessage: (nodeId: string, prompt: string) => void;
  onEditMessage?: (nodeId: string, messageId: string, newPrompt: string) => void;
  onStopStream?: (nodeId: string) => void;
  onSelectMessageText: (selection: PendingBranchSelection) => void;
  onClickBranch: (nodeId: string) => void;
  onClickNoteCitation?: (noteId: string, citationId: string) => void;
}

export const ChatWindow: React.FC<ChatWindowProps> = ({
  node,
  allNodes,
  allNotes = [],
  focusedNodeId = null,
  activeCitationId = null,
  jumpToMessage = null,
  streamingText,
  errorText,
  placeholder,
  emptyActionLabel,
  onEmptyAction,
  onSendMessage,
  onEditMessage,
  onStopStream,
  onSelectMessageText,
  onClickBranch,
  onClickNoteCitation,
}) => {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [detachedFromBottom, setDetachedFromBottom] = useState(false);
  const [flashedMsgId, setFlashedMsgId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const editComposingRef = useRef(false);
  const editCompEndRef = useRef(0);
  const isStreaming = streamingText !== null;

  // Group note citations belonging to messages in this node
  const citationsByMessage = useMemo(() => {
    const map = new Map<string, NoteCitationWithTitle[]>();
    for (const note of allNotes) {
      for (const cit of note.citations) {
        if (cit.source_kind === 'message' && cit.message_id) {
          const list = map.get(cit.message_id) || [];
          list.push({ ...cit, noteTitle: note.title });
          map.set(cit.message_id, list);
        }
      }
    }
    return map;
  }, [allNotes]);

  // Smoothly scroll to a jumped citation's exact mark or message bubble
  useEffect(() => {
    if (!jumpToMessage || jumpToMessage.nodeId !== node.id) return;
    const scrollTarget = () => {
      const listEl = listRef.current;
      if (!listEl) return;
      detachAutoScroll();
      let targetEl: Element | null = null;
      if (jumpToMessage.citationId) {
        targetEl = listEl.querySelector(
          `mark.note-highlight[data-citation-id="${CSS.escape(jumpToMessage.citationId)}"]`
        );
      }
      if (!targetEl && jumpToMessage.messageId) {
        targetEl = listEl.querySelector(`[data-message-id="${CSS.escape(jumpToMessage.messageId)}"]`);
      }
      if (targetEl) {
        programmaticScrollRef.current = true;
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        setTimeout(() => {
          programmaticScrollRef.current = false;
        }, 450);
      }
      if (jumpToMessage.messageId) {
        setFlashedMsgId(jumpToMessage.messageId);
      }
    };
    const t1 = setTimeout(scrollTarget, 40);
    const t2 = setTimeout(() => setFlashedMsgId(null), 1600);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [jumpToMessage, node.id]);

  const detachAutoScroll = () => {
    stickToBottomRef.current = false;
    setDetachedFromBottom(true);
  };

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;

    const currentTop = el.scrollTop;
    const prevTop = lastScrollTopRef.current;
    lastScrollTopRef.current = currentTop;

    // Ignore scroll events triggered by our own programmatic scrollTop assignment
    if (programmaticScrollRef.current) {
      programmaticScrollRef.current = false;
      return;
    }

    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    if (currentTop < prevTop) {
      // User moved upward (even 1px): immediately lock viewport and never re-stick on upward motion
      detachAutoScroll();
      return;
    }

    // Only re-attach when the user explicitly scrolls DOWN all the way to the very bottom
    if (currentTop > prevTop && distanceFromBottom <= 6) {
      stickToBottomRef.current = true;
      setDetachedFromBottom(false);
    } else if (distanceFromBottom > 6 && !stickToBottomRef.current) {
      setDetachedFromBottom(true);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0) {
      detachAutoScroll();
    }
  };

  const handlePointerDown = () => {
    // Pause auto-scroll if user clicks/drags scrollbar or selects text during streaming
    if (isStreaming) {
      detachAutoScroll();
    }
  };

  const scrollToBottom = () => {
    const el = listRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setDetachedFromBottom(false);
    const prev = el.scrollTop;
    el.scrollTop = el.scrollHeight;
    if (el.scrollTop !== prev) {
      programmaticScrollRef.current = true;
      requestAnimationFrame(() => {
        programmaticScrollRef.current = false;
      });
    }
    lastScrollTopRef.current = el.scrollTop;
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (stickToBottomRef.current) {
      const prev = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      if (el.scrollTop !== prev) {
        programmaticScrollRef.current = true;
        requestAnimationFrame(() => {
          programmaticScrollRef.current = false;
        });
      }
      lastScrollTopRef.current = el.scrollTop;
    } else if (el.scrollHeight - el.scrollTop - el.clientHeight > 6) {
      setDetachedFromBottom(true);
    }
  }, [node.messages.length, streamingText]);

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput('');
    stickToBottomRef.current = true;
    setDetachedFromBottom(false);
    onSendMessage(node.id, trimmed);
  };

  const handleAssistantMouseUp = (msgId: string, e: React.MouseEvent<HTMLDivElement>) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;

    const container = e.currentTarget;
    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return;

    const text = extractCleanSelectionText(range) || sel.toString().trim();
    if (text.length < 2) return;

    const mdBody = container.querySelector('.md-body') as HTMLElement | null;
    const offsets = mdBody ? computeNormalizedOffsetsForRange(mdBody, range) : null;

    const rects = range.getClientRects();
    const topRect = rects[0] || range.getBoundingClientRect();
    onSelectMessageText({
      parentNodeId: node.id,
      parentMessageId: msgId,
      sourceKind: 'message',
      quoteText: text,
      quoteMeta: {
        message_id: msgId,
        ...(offsets || {}),
      },
      anchorX: topRect.left + topRect.width / 2,
      anchorY: topRect.top,
    });
  };

  return (
    <div className="chat-window">
      <div className="chat-messages-wrap">
        <div
          className="chat-messages"
          ref={listRef}
          onScroll={handleScroll}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onTouchStart={handlePointerDown}
        >
        {node.messages.length === 0 && !isStreaming && (
          <div className="empty-state" style={{ padding: '24px 16px' }}>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {node.depth === 0 ? t.emptyRootMsg : t.emptyBranchMsg}
            </div>
            {emptyActionLabel && onEmptyAction && (
              <button className="btn btn-primary" onClick={onEmptyAction}>
                <Sparkles size={14} />
                {emptyActionLabel}
              </button>
            )}
          </div>
        )}

        {node.messages.map((msg, index) => {
          const childBranches =
            msg.role === 'assistant'
              ? allNodes.filter((n) => n.parent_message_id === msg.id)
              : [];
          const isEditing = msg.role === 'user' && editingMsgId === msg.id;

          const startEdit = () => {
            setEditingMsgId(msg.id);
            setEditingText(msg.content);
          };

          const cancelEdit = () => {
            setEditingMsgId(null);
            setEditingText('');
          };

          const confirmEdit = () => {
            const trimmed = editingText.trim();
            if (!trimmed || !onEditMessage || isStreaming) return;
            setEditingMsgId(null);
            setEditingText('');
            stickToBottomRef.current = true;
            setDetachedFromBottom(false);
            onEditMessage(node.id, msg.id, trimmed);
          };

          return (
            <div
              key={msg.id}
              data-message-id={msg.id}
              className={`msg-item ${flashedMsgId === msg.id ? 'citation-jump-flash' : ''}`}
            >
              <div className="msg-meta">
                <span className={`msg-role-tag ${msg.role}`}>
                  {msg.role === 'user'
                    ? node.depth === 0 && index === 0
                      ? t.roleReadingPrompt
                      : t.roleYourQuestion
                    : t.roleAssistantHint}
                </span>

                {msg.role === 'user' && onEditMessage && !isStreaming && !isEditing && (
                  <button
                    type="button"
                    className="msg-edit-btn"
                    onClick={startEdit}
                    title={t.editBtnTitle}
                  >
                    <Pencil size={11} />
                    {t.editBtn}
                  </button>
                )}
              </div>

              {msg.role === 'user' ? (
                isEditing ? (
                  <div className="msg-edit-box">
                    <textarea
                      className="chat-textarea"
                      rows={Math.min(10, Math.max(3, editingText.split('\n').length + 1))}
                      style={{ maxHeight: 260, background: '#fff' }}
                      value={editingText}
                      autoFocus
                      onChange={(e) => setEditingText(e.target.value)}
                      onCompositionStart={() => {
                        editComposingRef.current = true;
                      }}
                      onCompositionEnd={() => {
                        editComposingRef.current = false;
                        editCompEndRef.current = Date.now();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          if (
                            e.nativeEvent.isComposing ||
                            e.keyCode === 229 ||
                            editComposingRef.current ||
                            Date.now() - editCompEndRef.current < 300
                          ) {
                            return;
                          }
                          e.preventDefault();
                          cancelEdit();
                        } else if (
                          e.key === 'Enter' &&
                          (e.metaKey || e.ctrlKey) &&
                          !e.nativeEvent.isComposing &&
                          !editComposingRef.current &&
                          e.keyCode !== 229
                        ) {
                          e.preventDefault();
                          confirmEdit();
                        }
                      }}
                    />
                    <div className="msg-edit-actions">
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {t.editHint}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="btn" style={{ height: 27, fontSize: 12 }} onClick={cancelEdit}>
                          {t.cancelBtn}
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ height: 27, fontSize: 12 }}
                          disabled={!editingText.trim()}
                          onClick={confirmEdit}
                        >
                          <RotateCcw size={12} />
                          {t.saveRegenBtn}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="msg-bubble user">{msg.content}</div>
                )
              ) : (
                <div
                  className="msg-bubble assistant"
                  onMouseUp={(e) => handleAssistantMouseUp(msg.id, e)}
                >
                  <MarkdownContent
                    content={msg.content}
                    childBranches={childBranches}
                    activeBranchId={focusedNodeId}
                    onClickBranch={onClickBranch}
                    noteCitations={citationsByMessage.get(msg.id) || []}
                    activeCitationId={activeCitationId}
                    onClickNoteCitation={onClickNoteCitation}
                  />
                  {childBranches.length > 0 && (
                    <div className="msg-child-chips">
                      {childBranches.map((child) => (
                        <button
                          key={child.id}
                          type="button"
                          className={`child-chip ${focusedNodeId === child.id ? 'active-branch' : ''}`}
                          onClick={() => onClickBranch(child.id)}
                          title={t.chipTooltip(child.depth, child.title)}
                        >
                          <CornerDownRight size={12} />
                          <span>L{child.depth}</span>
                          <span className="child-chip-text">{child.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {isStreaming && (
          <div className="msg-item">
            <div className="msg-meta">
              <span className="msg-role-tag assistant">{t.streamingHeader}</span>
            </div>
            <div className="msg-bubble assistant">
              {streamingText ? (
                <>
                  <MarkdownContent content={streamingText} />
                  <span className="streaming-cursor" />
                </>
              ) : (
                <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                  {t.streamingWaiting}
                  <span className="streaming-cursor" />
                </span>
              )}
            </div>
          </div>
        )}

        {errorText && <div className="error-banner">{errorText}</div>}
        </div>

        {detachedFromBottom && (
          <button
            type="button"
            className="scroll-bottom-btn"
            onClick={scrollToBottom}
            title={t.backToBottomTitle}
          >
            <ArrowDown size={13} />
            {isStreaming ? t.backToBottomStreaming : t.backToBottom}
          </button>
        )}
      </div>

      <div className="chat-input-bar">
        <textarea
          className="chat-textarea"
          rows={1}
          placeholder={placeholder}
          value={input}
          disabled={isStreaming}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        {isStreaming && onStopStream ? (
          <button
            className="btn"
            style={{ height: 38, color: 'var(--danger)' }}
            onClick={() => onStopStream(node.id)}
            title={t.stopStreamTitle}
          >
            <Square size={14} />
          </button>
        ) : (
          <button
            className="btn btn-primary"
            style={{ height: 38 }}
            disabled={!input.trim() || isStreaming}
            onClick={handleSend}
            title={t.sendTitle}
          >
            <Send size={14} />
          </button>
        )}
      </div>
    </div>
  );
};
