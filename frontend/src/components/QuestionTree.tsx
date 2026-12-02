import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Eye, EyeOff, GitBranch, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';
import type { TreeNode } from '../types';

interface QuestionTreeProps {
  rootNode: TreeNode;
  allNodes: TreeNode[];
  focusedNodeId: string | null;
  onToggleNodeOpen: (nodeId: string, nextOpen: boolean) => void;
  onToggleAll: (open: boolean) => void;
  onFocusNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

function depthBadgeClass(depth: number): string {
  if (depth <= 1) return 'depth-1';
  if (depth === 2) return 'depth-2';
  if (depth === 3) return 'depth-3';
  return 'depth-4';
}

export const QuestionTree: React.FC<QuestionTreeProps> = ({
  rootNode,
  allNodes,
  focusedNodeId,
  onToggleNodeOpen,
  onToggleAll,
  onFocusNode,
  onDeleteNode,
}) => {
  const { t } = useI18n();
  const [panelCollapsed, setPanelCollapsed] = useState(false);

  const branchCount = useMemo(() => allNodes.filter((n) => n.depth > 0).length, [allNodes]);
  const openCount = useMemo(() => allNodes.filter((n) => n.depth > 0 && n.is_open).length, [allNodes]);

  const childrenMap = useMemo(() => {
    const map = new Map<string, TreeNode[]>();
    for (const node of allNodes) {
      if (!node.parent_id) continue;
      const list = map.get(node.parent_id) || [];
      list.push(node);
      map.set(node.parent_id, list);
    }
    return map;
  }, [allNodes]);

  const renderSubtree = (parentId: string, level: number): React.ReactNode => {
    const children = childrenMap.get(parentId) || [];
    return children.map((node) => {
      const hasChildren = (childrenMap.get(node.id) || []).length > 0;
      const isFocused = focusedNodeId === node.id;
      const srcTag =
        node.source_kind === 'pdf'
          ? `PDF P.${node.quote_meta?.page || '?'}`
          : node.depth === 1
          ? t.srcRoot
          : `L${node.depth - 1}`;

      return (
        <React.Fragment key={node.id}>
          <div
            className={`tree-node-row ${node.is_open ? 'open' : ''} ${isFocused ? 'focused' : ''}`}
            style={{ paddingLeft: 8 + level * 16 }}
          >
            <div
              className="tree-node-main"
              onClick={() => {
                if (!node.is_open) {
                  onToggleNodeOpen(node.id, true);
                }
                onFocusNode(node.id);
              }}
              title={`${node.title}${node.quote_text ? `\n“${node.quote_text}”` : ''}`}
            >
              <span className={`depth-badge ${depthBadgeClass(node.depth)}`}>L{node.depth}</span>
              <span style={{ fontSize: 10.5, color: 'var(--text-muted)', flexShrink: 0 }}>{srcTag}</span>
              <span className="tree-node-title">{node.title}</span>
            </div>

            <button
              type="button"
              className={`toggle-switch ${node.is_open ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleNodeOpen(node.id, !node.is_open);
              }}
              title={node.is_open ? t.toggleHideTip : t.toggleShowTip}
            >
              {node.is_open ? <Eye size={11} /> : <EyeOff size={11} />}
              {node.is_open ? t.nodeOpen : t.nodeHidden}
            </button>

            <button
              type="button"
              className="btn btn-icon btn-danger-ghost"
              style={{ width: 22, height: 22 }}
              title={hasChildren ? t.deleteWithChildrenTip : t.deleteNodeTip}
              onClick={(e) => {
                e.stopPropagation();
                onDeleteNode(node.id);
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
          {renderSubtree(node.id, level + 1)}
        </React.Fragment>
      );
    });
  };

  return (
    <div className={`tree-panel ${panelCollapsed ? 'collapsed' : ''}`}>
      <div className="pane-header" style={{ cursor: 'pointer' }} onClick={() => setPanelCollapsed((c) => !c)}>
        <div className="pane-title">
          {panelCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          <GitBranch size={14} style={{ color: 'var(--accent)' }} />
          <span>{t.treeTitle}</span>
          <span style={{ fontSize: 11.5, fontWeight: 400, color: 'var(--text-muted)' }}>
            ({t.treeCount(openCount, branchCount)})
          </span>
        </div>

        {branchCount > 0 && !panelCollapsed && (
          <div style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
            <button
              className="btn btn-ghost"
              style={{ height: 24, fontSize: 11.5 }}
              onClick={() => onToggleAll(true)}
            >
              {t.openAll}
            </button>
            <button
              className="btn btn-ghost"
              style={{ height: 24, fontSize: 11.5 }}
              onClick={() => onToggleAll(false)}
            >
              {t.closeAll}
            </button>
          </div>
        )}
      </div>

      {!panelCollapsed && (
        <div className="tree-body">
          {branchCount === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '8px 6px', lineHeight: 1.6 }}>
              {t.treeEmpty}
            </div>
          ) : (
            renderSubtree(rootNode.id, 0)
          )}
        </div>
      )}
    </div>
  );
};
