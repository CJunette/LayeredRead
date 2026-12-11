import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, EyeOff, FileText, Layers, Maximize2, Minimize2 } from 'lucide-react';
import { useI18n } from '../i18n';
import type { DocumentNote, PendingBranchSelection, TreeNode } from '../types';
import { recoverCleanQuoteDisplay } from '../utils/selection';
import { ChatWindow, type JumpToMessageTarget } from './ChatWindow';
import { MarkdownContent } from './MarkdownContent';
import { QuestionTree } from './QuestionTree';

interface ExpansionWorkspaceProps {
  rootNode: TreeNode;
  allNodes: TreeNode[];
  allNotes: DocumentNote[];
  focusedNodeId: string | null;
  focusSeq: number;
  activeCitationId: string | null;
  jumpToMessage: JumpToMessageTarget | null;
  maximizedNodeId: string | null;
  streamingByNode: Record<string, string | null>;
  errorByNode: Record<string, string | null>;
  onToggleNodeOpen: (nodeId: string, nextOpen: boolean) => void;
  onToggleMaximize: (nodeId: string) => void;
  onToggleAll: (open: boolean) => void;
  onFocusNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onSendMessage: (nodeId: string, prompt: string) => void;
  onEditMessage: (nodeId: string, messageId: string, newPrompt: string) => void;
  onStopStream: (nodeId: string) => void;
  onSelectMessageText: (selection: PendingBranchSelection) => void;
  onClickNoteCitation: (noteId: string, citationId: string) => void;
  onJumpToPdfPage: (page: number) => void;
  onOpenSharedDocument: (documentId:string, nodeId:string) => void;
}

interface ConnectorLine {
  id: string;
  parentId: string;
  childId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  highlighted: boolean;
}

const COLLAPSED_STORAGE_KEY = 'layeredread_collapsed_cards_v1';
const LAYER_WIDTHS_STORAGE_KEY = 'layeredread_layer_widths_v1';
const DEFAULT_LAYER_WIDTH = 390;
const MIN_LAYER_WIDTH = 260;
const MAX_LAYER_WIDTH = 760;

function loadLayerWidths(): Record<number, number> {
  try {
    const raw = localStorage.getItem(LAYER_WIDTHS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLayerWidths(widths: Record<number, number>) {
  try {
    localStorage.setItem(LAYER_WIDTHS_STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // ignore
  }
}

function loadCollapsedSet(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveCollapsedSet(set: Set<string>) {
  try {
    localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

function depthBadgeClass(depth: number): string {
  if (depth <= 1) return 'depth-1';
  if (depth === 2) return 'depth-2';
  if (depth === 3) return 'depth-3';
  return 'depth-4';
}

export const ExpansionWorkspace: React.FC<ExpansionWorkspaceProps> = ({
  rootNode,
  allNodes,
  allNotes,
  focusedNodeId,
  focusSeq,
  activeCitationId,
  jumpToMessage,
  maximizedNodeId,
  streamingByNode,
  errorByNode,
  onToggleNodeOpen,
  onToggleMaximize,
  onToggleAll,
  onFocusNode,
  onDeleteNode,
  onSendMessage,
  onEditMessage,
  onStopStream,
  onSelectMessageText,
  onClickNoteCitation,
  onJumpToPdfPage,
  onOpenSharedDocument,
}) => {
  const { t } = useI18n();
  const boardInnerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const colBodyRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const rafRef = useRef<number | null>(null);

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => loadCollapsedSet());
  const [layerWidths, setLayerWidths] = useState<Record<number, number>>(() => loadLayerWidths());
  const [resizingDepth, setResizingDepth] = useState<number | null>(null);
  const [connectors, setConnectors] = useState<ConnectorLine[]>([]);
  const [svgBounds, setSvgBounds] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const dragRef = useRef<{ depth: number; startX: number; startWidth: number } | null>(null);
  const latestWidthsRef = useRef<Record<number, number>>(layerWidths);
  latestWidthsRef.current = layerWidths;

  useEffect(() => {
    const handleMouseUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setResizingDepth(null);
      document.body.classList.remove('is-dragging-ui');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      saveLayerWidths(latestWidthsRef.current);
    };

    const handleMouseMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if ((e.buttons & 1) === 0) {
        handleMouseUp();
        return;
      }
      const nextWidth = Math.min(
        MAX_LAYER_WIDTH,
        Math.max(MIN_LAYER_WIDTH, Math.round(drag.startWidth + (e.clientX - drag.startX)))
      );
      setLayerWidths((prev) => {
        if (prev[drag.depth] === nextWidth) return prev;
        return { ...prev, [drag.depth]: nextWidth };
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp);
      document.body.classList.remove('is-dragging-ui');
    };
  }, []);

  const startResizeLayer = (depth: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const currentWidth = layerWidths[depth] ?? DEFAULT_LAYER_WIDTH;
    dragRef.current = { depth, startX: e.clientX, startWidth: currentWidth };
    setResizingDepth(depth);
    document.body.classList.add('is-dragging-ui');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const resetLayerWidth = (depth: number) => {
    setLayerWidths((prev) => {
      const next = { ...prev, [depth]: DEFAULT_LAYER_WIDTH };
      saveLayerWidths(next);
      return next;
    });
  };

  const toggleCardCollapsed = (nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      saveCollapsedSet(next);
      return next;
    });
  };

  const nodeMap = useMemo(() => {
    const m = new Map<string, TreeNode>();
    for (const n of allNodes) m.set(n.id, n);
    return m;
  }, [allNodes]);

  const msgContentMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of allNodes) {
      for (const msg of n.messages) m.set(msg.id, msg.content);
    }
    return m;
  }, [allNodes]);

  // Group open branches by depth (L1, L2, L3...) so deeper layers extend infinitely to the right
  const layerColumns = useMemo(() => {
    const byParent = new Map<string, TreeNode[]>();
    for (const n of allNodes) {
      if (!n.parent_id) continue;
      const list = byParent.get(n.parent_id) || [];
      list.push(n);
      byParent.set(n.parent_id, list);
    }

    const dfsOrderedOpen: TreeNode[] = [];
    const dfs = (parentId: string) => {
      const children = byParent.get(parentId) || [];
      for (const c of children) {
        if (c.is_open) dfsOrderedOpen.push(c);
        dfs(c.id);
      }
    };
    dfs(rootNode.id);

    const byDepth = new Map<number, TreeNode[]>();
    for (const node of dfsOrderedOpen) {
      const list = byDepth.get(node.depth) || [];
      list.push(node);
      byDepth.set(node.depth, list);
    }

    return Array.from(byDepth.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([depth, nodes]) => ({ depth, nodes }));
  }, [allNodes, rootNode.id]);

  // Compute ancestor + descendant lineage of focusedNodeId so its connector path highlights vividly
  const focusedLineage = useMemo(() => {
    const set = new Set<string>();
    if (!focusedNodeId) return set;
    // Walk up ancestors
    let cur: TreeNode | undefined = nodeMap.get(focusedNodeId);
    while (cur) {
      set.add(cur.id);
      cur = cur.parent_id ? nodeMap.get(cur.parent_id) : undefined;
    }
    // Walk down descendants
    const queue = [focusedNodeId];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const n of allNodes) {
        if (n.parent_id === id && !set.has(n.id)) {
          set.add(n.id);
          queue.push(n.id);
        }
      }
    }
    return set;
  }, [focusedNodeId, nodeMap, allNodes]);

  // Recalculate SVG connector lines between every open L_t card and its open L_{t+1} child cards
  const recomputeConnectors = useCallback(() => {
    const inner = boardInnerRef.current;
    if (!inner) {
      setConnectors([]);
      return;
    }

    const innerRect = inner.getBoundingClientRect();
    setSvgBounds({ w: Math.ceil(inner.scrollWidth), h: Math.ceil(inner.scrollHeight) });

    const openNodes = layerColumns.flatMap((c) => c.nodes);
    const openById = new Map(openNodes.map((n) => [n.id, n]));
    const nextLines: ConnectorLine[] = [];

    for (const child of openNodes) {
      if (!child.parent_id) continue;
      const parent = openById.get(child.parent_id);
      if (!parent) continue;

      const parentEl = cardRefs.current.get(parent.id);
      const childEl = cardRefs.current.get(child.id);
      if (!parentEl || !childEl) continue;

      const pRect = parentEl.getBoundingClientRect();
      const cRect = childEl.getBoundingClientRect();

      const pColBody = colBodyRefs.current.get(parent.depth)?.getBoundingClientRect();
      const cColBody = colBodyRefs.current.get(child.depth)?.getBoundingClientRect();

      // Anchor Y on parent (prefer exact visible highlight mark inside parent if expanded, else header center)
      let rawY1 = pRect.top + Math.min(19, pRect.height / 2);
      if (!collapsedIds.has(parent.id)) {
        const markEl = parentEl.querySelector(`mark.branch-highlight[data-branch-id="${child.id}"]`);
        if (markEl) {
          const mRect = markEl.getBoundingClientRect();
          if (mRect.height > 0 && mRect.bottom >= pRect.top + 36 && mRect.top <= pRect.bottom - 12) {
            rawY1 = mRect.top + mRect.height / 2;
          }
        }
      }

      // Clamp parent anchor Y inside parent card & parent column viewport
      const pMinY = Math.max(pRect.top + 14, pColBody ? pColBody.top + 10 : -Infinity);
      const pMaxY = Math.min(pRect.bottom - 14, pColBody ? pColBody.bottom - 10 : Infinity);
      const clampedY1 = pMinY <= pMaxY ? Math.min(Math.max(rawY1, pMinY), pMaxY) : pRect.top + 18;

      // Anchor Y on child (header left center, clamped to child column viewport)
      const rawY2 = cRect.top + Math.min(19, cRect.height / 2);
      const cMinY = Math.max(cRect.top + 14, cColBody ? cColBody.top + 10 : -Infinity);
      const cMaxY = Math.min(cRect.bottom - 14, cColBody ? cColBody.bottom - 10 : Infinity);
      const clampedY2 = cMinY <= cMaxY ? Math.min(Math.max(rawY2, cMinY), cMaxY) : cRect.top + 18;

      const x1 = pRect.right - innerRect.left;
      const y1 = clampedY1 - innerRect.top;
      const x2 = cRect.left - innerRect.left;
      const y2 = clampedY2 - innerRect.top;

      if (x2 > x1 + 4) {
        nextLines.push({
          id: `${parent.id}->${child.id}`,
          parentId: parent.id,
          childId: child.id,
          x1,
          y1,
          x2,
          y2,
          highlighted: focusedLineage.has(parent.id) && focusedLineage.has(child.id),
        });
      }
    }

    setConnectors(nextLines);
  }, [layerColumns, collapsedIds, focusedLineage]);

  const scheduleRecompute = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      recomputeConnectors();
    });
  }, [recomputeConnectors]);

  useEffect(() => {
    scheduleRecompute();
  }, [scheduleRecompute, layerWidths, streamingByNode, focusSeq]);

  useEffect(() => {
    const inner = boardInnerRef.current;
    if (!inner) return;

    const ro = new ResizeObserver(() => scheduleRecompute());
    ro.observe(inner);

    const onScrollCapture = () => scheduleRecompute();
    inner.addEventListener('scroll', onScrollCapture, true);
    window.addEventListener('resize', scheduleRecompute);

    return () => {
      ro.disconnect();
      inner.removeEventListener('scroll', onScrollCapture, true);
      window.removeEventListener('resize', scheduleRecompute);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [scheduleRecompute]);

  // Auto-expand and scroll into view when explicitly focusing a node (e.g. from tree or highlight click)
  useEffect(() => {
    if (!focusedNodeId) return;
    setCollapsedIds((prev) => {
      if (!prev.has(focusedNodeId)) return prev;
      const next = new Set(prev);
      next.delete(focusedNodeId);
      saveCollapsedSet(next);
      return next;
    });
    const el = cardRefs.current.get(focusedNodeId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [focusedNodeId, focusSeq, layerColumns.length]);

  const buildBreadcrumb = (node: TreeNode): TreeNode[] => {
    const path: TreeNode[] = [];
    let cur: TreeNode | undefined = node;
    while (cur) {
      path.push(cur);
      cur = cur.parent_id ? nodeMap.get(cur.parent_id) : undefined;
    }
    return path.reverse();
  };

  return (
    <section className="pane right-pane">
      <QuestionTree
        rootNode={rootNode}
        allNodes={allNodes}
        focusedNodeId={focusedNodeId}
        onToggleNodeOpen={onToggleNodeOpen}
        onToggleAll={onToggleAll}
        onFocusNode={onFocusNode}
        onDeleteNode={onDeleteNode}
      />

      <div className="expansions-board">
        {layerColumns.length === 0 ? (
          <div className="empty-state" style={{ width: '100%' }}>
            <div className="empty-icon">
              <Layers size={24} />
            </div>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-main)' }}>
              {t.boardEmptyTitle}
            </div>
            <div style={{ fontSize: 12.5, maxWidth: 320, lineHeight: 1.65 }}>
              {t.boardEmptyDesc}
            </div>
          </div>
        ) : (
          <div ref={boardInnerRef} className="expansions-board-inner">
            {/* SVG logical connector lines between L_t and L_{t+1} dialogs */}
            {connectors.length > 0 && svgBounds.w > 0 && svgBounds.h > 0 && (
              <svg
                className="layer-connectors-svg"
                width={svgBounds.w}
                height={svgBounds.h}
                aria-hidden="true"
              >
                {connectors
                  .slice()
                  .sort((a, b) => Number(a.highlighted) - Number(b.highlighted))
                  .map((line) => {
                    const dx = Math.max(24, Math.abs(line.x2 - line.x1) * 0.55);
                    const pathD = `M ${line.x1} ${line.y1} C ${line.x1 + dx} ${line.y1}, ${line.x2 - dx} ${line.y2}, ${line.x2} ${line.y2}`;
                    const stroke = line.highlighted ? '#3652d9' : '#94a3b8';
                    const opacity = line.highlighted ? 0.92 : 0.52;
                    const strokeWidth = line.highlighted ? 2.4 : 1.6;
                    return (
                      <g key={line.id} opacity={opacity}>
                        <path
                          d={pathD}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={strokeWidth}
                          strokeLinecap="round"
                        />
                        <circle cx={line.x1} cy={line.y1} r={line.highlighted ? 3.8 : 3} fill={stroke} />
                        <circle cx={line.x2} cy={line.y2} r={line.highlighted ? 3.8 : 3} fill={stroke} />
                      </g>
                    );
                  })}
              </svg>
            )}

            {layerColumns.map(({ depth, nodes }) => {
              const expandedCount = nodes.filter((n) => !collapsedIds.has(n.id)).length;
              const colWidth = layerWidths[depth] ?? DEFAULT_LAYER_WIDTH;
              return (
                <div key={`layer-${depth}`} className="layer-column-wrap">
                  <div className="layer-column" style={{ width: colWidth }}>
                    <div className="layer-column-header">
                      <span className={`depth-badge ${depthBadgeClass(depth)}`}>L{depth}</span>
                      <span className="layer-column-title">{t.layerHeader(depth)}</span>
                      <span className="layer-column-count">{t.layerWinCount(nodes.length)}</span>
                    </div>

                    <div
                      className="layer-column-body"
                      ref={(el) => {
                        if (el) colBodyRefs.current.set(depth, el);
                        else colBodyRefs.current.delete(depth);
                      }}
                    >
                      {nodes.map((node) => {
                        const path = buildBreadcrumb(node);
                        const isFocused = focusedNodeId === node.id;
                        const isMaximized = maximizedNodeId === node.id;
                        const isCollapsed = !isMaximized && collapsedIds.has(node.id);
                        const pdfPage = node.source_kind === 'pdf' ? node.quote_meta?.page : undefined;
                        const shouldStretch = !isCollapsed && expandedCount === 1;

                        return (
                          <div
                            key={node.id}
                            ref={(el) => {
                              if (el) cardRefs.current.set(node.id, el);
                              else cardRefs.current.delete(node.id);
                            }}
                            className={`expansion-card ${isFocused ? 'focused' : ''} ${
                              shouldStretch ? 'full-height' : ''
                            } ${isCollapsed ? 'collapsed' : ''} ${isMaximized ? 'maximized' : ''}`}
                            onClick={() => {
                              if (!isCollapsed) onFocusNode(node.id);
                            }}
                            onFocusCapture={() => {
                              if (!isCollapsed && !isFocused) onFocusNode(node.id);
                            }}
                          >
                            <div
                              className="expansion-card-header"
                              style={isMaximized ? { cursor: 'default' } : undefined}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!isMaximized) toggleCardCollapsed(node.id);
                              }}
                              title={isMaximized ? undefined : isCollapsed ? t.headerExpandTip : t.headerCollapseTip}
                            >
                              <div className="breadcrumb">
                                {path.map((p, idx) => (
                                  <React.Fragment key={p.id}>
                                    {idx > 0 && <ChevronRight size={12} style={{ color: 'var(--text-muted)' }} />}
                                    <span
                                      style={{
                                        fontWeight: idx === path.length - 1 ? 600 : 400,
                                        color: idx === path.length - 1 ? 'var(--text-main)' : 'var(--text-secondary)',
                                        maxWidth: isMaximized ? 260 : 130,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                      title={p.depth === 0 ? t.breadcrumbRoot : p.title}
                                    >
                                      {p.depth === 0 ? t.breadcrumbRoot : p.title}
                                    </span>
                                  </React.Fragment>
                                ))}
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                                {node.shared_target_id && <button type="button" className="btn btn-ghost" style={{height:22,padding:'0 6px',fontSize:11,maxWidth:160,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}} title={node.shared_target_title} onClick={e=>{e.stopPropagation(); onOpenSharedDocument(node.shared_target_id!,node.id);}}>↔ {node.shared_target_title}</button>}
                                {!isMaximized && (
                                  <span
                                    style={{
                                      width: 22,
                                      height: 22,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: 'var(--text-secondary)',
                                    }}
                                    aria-hidden="true"
                                  >
                                    {isCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                                  </span>
                                )}

                                <button
                                  type="button"
                                  className={`btn btn-ghost ${isMaximized ? 'btn-active-pill' : ''}`}
                                  style={{ height: 22, padding: '0 6px', fontSize: 11, gap: 4 }}
                                  title={isMaximized ? t.restoreBtnTitle : t.maximizeBtnTitle}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (!isMaximized && collapsedIds.has(node.id)) {
                                      toggleCardCollapsed(node.id);
                                    }
                                    onToggleMaximize(node.id);
                                  }}
                                >
                                  {isMaximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                                  {isMaximized ? t.restoreBtn : t.maximizeBtn}
                                </button>

                                <button
                                  type="button"
                                  className="btn btn-ghost"
                                  style={{ height: 22, padding: '0 6px', fontSize: 11, gap: 4 }}
                                  title={t.hideBtnTitle}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (isMaximized) onToggleMaximize(node.id);
                                    onToggleNodeOpen(node.id, false);
                                  }}
                                >
                                  <EyeOff size={12} />
                                  {t.hideBtn}
                                </button>
                              </div>
                            </div>

                            {!isCollapsed && (
                              <>
                                {node.quote_text && (
                                  <div className="quote-banner">
                                    <div className="quote-banner-src">
                                      <span>
                                        {node.source_kind === 'pdf'
                                          ? t.quotedFromPdf(pdfPage || '?')
                                          : node.depth === 1
                                          ? t.quotedFromRoot
                                          : t.quotedFromLayer(node.depth - 1)}
                                      </span>
                                      {pdfPage && (
                                        <button
                                          type="button"
                                          className="btn btn-ghost"
                                          style={{ height: 20, fontSize: 11, padding: '0 6px', color: '#a16207' }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onJumpToPdfPage(pdfPage);
                                          }}
                                        >
                                          <FileText size={11} />
                                          {t.locatePdfBtn}
                                        </button>
                                      )}
                                    </div>
                                    <div className="quote-banner-text">
                                      <MarkdownContent
                                        content={recoverCleanQuoteDisplay(
                                          node.quote_text,
                                          node.parent_message_id ? msgContentMap.get(node.parent_message_id) : null
                                        )}
                                        className="popover-quote-md"
                                      />
                                    </div>
                                  </div>
                                )}

                                <div className="expansion-chat-body">
                                  <ChatWindow
                                    node={node}
                                    allNodes={allNodes}
                                    allNotes={allNotes}
                                    focusedNodeId={focusedNodeId}
                                    activeCitationId={activeCitationId}
                                    jumpToMessage={jumpToMessage}
                                    streamingText={streamingByNode[node.id] ?? null}
                                    errorText={errorByNode[node.id] ?? null}
                                    placeholder={t.branchPlaceholder}
                                    onSendMessage={onSendMessage}
                                    onEditMessage={onEditMessage}
                                    onStopStream={onStopStream}
                                    onSelectMessageText={onSelectMessageText}
                                    onClickNoteCitation={onClickNoteCitation}
                                    onClickBranch={(childId) => {
                                      const child = nodeMap.get(childId);
                                      if (child && !child.is_open) onToggleNodeOpen(childId, true);
                                      onFocusNode(childId);
                                    }}
                                  />
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div
                    className={`layer-col-resizer ${resizingDepth === depth ? 'active' : ''}`}
                    onMouseDown={(e) => startResizeLayer(depth, e)}
                    onDoubleClick={() => resetLayerWidth(depth)}
                    title={t.resizeHandleTip}
                  />
                </div>
              );
            })}
            <div className="expansions-trailing-spacer" aria-hidden="true" />
          </div>
        )}
      </div>
    </section>
  );
};
