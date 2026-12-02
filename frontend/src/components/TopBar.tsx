import React from 'react';
import { BookOpen, Cpu, Download, Plus, Settings, Trash2 } from 'lucide-react';
import type { AuthStatus, DocumentSummary } from '../types';

interface TopBarProps {
  documents: DocumentSummary[];
  currentDocId: string | null;
  authStatus: AuthStatus | null;
  currentModel: string;
  onChangeModel: (modelSlug: string) => void;
  onSelectDoc: (id: string) => void;
  onDeleteDoc: (id: string) => void;
  onOpenNewDoc: () => void;
  onOpenSettings: () => void;
  onExportMarkdown: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  documents,
  currentDocId,
  authStatus,
  currentModel,
  onChangeModel,
  onSelectDoc,
  onDeleteDoc,
  onOpenNewDoc,
  onOpenSettings,
  onExportMarkdown,
}) => {
  const models = authStatus?.available_models || [];

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <span className="brand-icon">
            <BookOpen size={15} />
          </span>
          <span>LayeredRead</span>
        </div>

        <div className="doc-select-wrap">
          <select
            className="doc-select"
            value={currentDocId || ''}
            onChange={(e) => e.target.value && onSelectDoc(e.target.value)}
            aria-label="选择已保存的论文"
          >
            {documents.length === 0 && <option value="">暂无论文 — 请先导入</option>}
            {documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.source_type === 'pdf' ? '📄 ' : '🌐 '}
                {d.title} {d.branch_count > 0 ? `(${d.branch_count} 分支)` : ''}
              </option>
            ))}
          </select>

          {currentDocId && (
            <button
              className="btn btn-icon btn-danger-ghost"
              title="删除当前论文记录"
              onClick={() => onDeleteDoc(currentDocId)}
            >
              <Trash2 size={14} />
            </button>
          )}

          <button className="btn btn-primary" onClick={onOpenNewDoc}>
            <Plus size={14} />
            导入论文 / 网址
          </button>
        </div>
      </div>

      <div className="topbar-right">
        {models.length > 0 && (
          <div className="model-select-wrap" title="快速切换当前使用的模型（Flash 速度最快，Neon 推理更深）">
            <Cpu size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <select
              className="model-select"
              value={currentModel}
              onChange={(e) => onChangeModel(e.target.value)}
              aria-label="切换模型"
            >
              {!models.some((m) => m.slug === currentModel) && currentModel && (
                <option value={currentModel}>{currentModel}</option>
              )}
              {models.map((m) => (
                <option key={m.slug} value={m.slug}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          className={`auth-pill ${authStatus?.authenticated ? 'ok' : 'warn'}`}
          onClick={onOpenSettings}
          title="查看或配置账号授权状态"
        >
          <span className="status-dot" />
          {authStatus?.authenticated ? '已授权' : '未登录授权'}
        </button>

        <button className="btn" onClick={onOpenSettings} title="默认阅读提示词与模型设置">
          <Settings size={14} />
          提示词
        </button>

        <button
          className="btn btn-primary"
          disabled={!currentDocId}
          onClick={onExportMarkdown}
          title="将当前论文的主对话与多层级扩展提问导出为 .md 文件"
        >
          <Download size={14} />
          导出 Markdown
        </button>
      </div>
    </header>
  );
};
