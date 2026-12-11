import React from 'react';
import { BookOpen, Cpu, Download, Languages, Plus, Settings, StickyNote, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';
import type { AuthStatus, DocumentSummary } from '../types';

interface TopBarProps {
  documents: DocumentSummary[];
  currentDocId: string | null;
  jointReading: boolean;
  jointBusy: boolean;
  onToggleJoint: (enabled:boolean) => void;
  authStatus: AuthStatus | null;
  currentModel: string;
  notesCount: number;
  notesOpen: boolean;
  onChangeModel: (modelSlug: string) => void;
  onSelectDoc: (id: string) => void;
  onDeleteDoc: (id: string) => void;
  onOpenNewDoc: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onToggleNotes: () => void;
  onExportNotes: () => void;
  onExportMarkdown: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  documents,
  currentDocId,
  jointReading,
  jointBusy,
  onToggleJoint,
  authStatus,
  currentModel,
  notesCount,
  notesOpen,
  onChangeModel,
  onSelectDoc,
  onDeleteDoc,
  onOpenNewDoc,
  onOpenLibrary,
  onOpenSettings,
  onToggleNotes,
  onExportNotes,
  onExportMarkdown,
}) => {
  const { lang, t, toggleLang } = useI18n();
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
            aria-label="Document selector"
          >
            {documents.length === 0 && <option value="">{t.noDocsOption}</option>}
            {documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.source_type === 'pdf' ? '📄 ' : '🌐 '}
                {d.title} {d.branch_count > 0 ? `(${t.branchesCount(d.branch_count)})` : ''}
              </option>
            ))}
          </select>

          {currentDocId && (
            <button
              className="btn btn-icon btn-danger-ghost"
              title={t.deleteDocTitle}
              onClick={() => onDeleteDoc(currentDocId)}
            >
              <Trash2 size={14} />
            </button>
          )}

          <button className="btn" onClick={onOpenLibrary}>📁 {lang === 'zh' ? '阅读库' : 'Libraries'}</button>
          <button className="btn btn-primary" onClick={onOpenNewDoc}>
            <Plus size={14} />
            {t.importBtn}
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <button className={`btn ${jointReading ? 'btn-emerald-soft' : ''}`} disabled={!currentDocId || jointBusy} aria-pressed={jointReading} onClick={() => onToggleJoint(!jointReading)} title={lang === 'zh' ? '为当前文章启用或关闭同库资料检索；下次提问生效' : 'Toggle related-library context for this paper; applies to the next question'}>{lang === 'zh' ? `联合阅读：${jointReading ? '开' : '关'}` : `Joint reading: ${jointReading ? 'On' : 'Off'}`}</button>
        {models.length > 0 && (
          <div className="model-select-wrap" title={t.modelSelectTitle}>
            <Cpu size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <select
              className="model-select"
              value={currentModel}
              onChange={(e) => onChangeModel(e.target.value)}
              aria-label="Model selector"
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
          title={t.authTitle}
        >
          <span className="status-dot" />
          {authStatus?.auth_method === 'api_key' ? (lang === 'zh' ? 'API 已配置' : 'API configured') : (authStatus?.authenticated ? t.authOk : t.authWarn)}
        </button>

        <button
          className="btn"
          style={{ padding: '0 8px' }}
          onClick={toggleLang}
          title={t.langSwitchTitle}
        >
          <Languages size={14} />
          {lang === 'en' ? '中文' : 'EN'}
        </button>

        <button className="btn" onClick={onOpenSettings} title={t.promptsBtnTitle}>
          <Settings size={14} />
          {t.promptsBtn}
        </button>

        <button
          className={`btn ${notesOpen ? 'btn-emerald-soft' : ''}`}
          disabled={!currentDocId}
          onClick={onToggleNotes}
          title={t.notesBtnTitle}
        >
          <StickyNote size={14} style={notesOpen ? { color: '#059669' } : undefined} />
          {t.notesBtn}
          {notesCount > 0 && <span className="topbar-note-badge">{notesCount}</span>}
        </button>

        <button
          className="btn btn-emerald-soft"
          disabled={!currentDocId || notesCount === 0}
          onClick={onExportNotes}
          title={t.exportNotesBtnTitle}
        >
          <Download size={14} />
          {t.exportNotesBtn}
        </button>

        <button
          className="btn btn-primary"
          disabled={!currentDocId}
          onClick={onExportMarkdown}
          title={t.exportBtnTitle}
        >
          <Download size={14} />
          {t.exportBtn}
        </button>
      </div>
    </header>
  );
};
