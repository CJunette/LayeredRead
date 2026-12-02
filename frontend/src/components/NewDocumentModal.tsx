import React, { useRef, useState } from 'react';
import { FileUp, Globe, Loader2, X } from 'lucide-react';
import { api } from '../api';
import type { DocumentFull } from '../types';

interface NewDocumentModalProps {
  defaultPrompt: string;
  onClose: () => void;
  onCreated: (doc: DocumentFull, initialPrompt: string, autoRead: boolean) => void;
}

export const NewDocumentModal: React.FC<NewDocumentModalProps> = ({
  defaultPrompt,
  onClose,
  onCreated,
}) => {
  const [tab, setTab] = useState<'file' | 'url' | 'text'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [url, setUrl] = useState('');
  const [rawTitle, setRawTitle] = useState('');
  const [rawContent, setRawContent] = useState('');
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [autoRead, setAutoRead] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let doc: DocumentFull;
      if (tab === 'file') {
        if (!selectedFile) {
          throw new Error('请先选择一个 PDF / HTML / Markdown 文件');
        }
        doc = await api.uploadPdf(selectedFile);
      } else if (tab === 'url') {
        if (!url.trim()) {
          throw new Error('请输入论文或网页网址');
        }
        doc = await api.ingestUrl(url.trim());
      } else {
        if (!rawContent.trim()) {
          throw new Error('请粘贴要阅读的文章正文或 HTML 内容');
        }
        doc = await api.ingestText(rawContent.trim(), rawTitle.trim());
      }
      onCreated(doc, prompt.trim() || defaultPrompt, autoRead);
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>导入论文 PDF、网页链接或正文</span>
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
                onClick={() => setTab('file')}
              >
                📄 上传 PDF / HTML
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'url' ? 'active' : ''}`}
                onClick={() => setTab('url')}
              >
                🌐 网页 / 论文链接
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'text' ? 'active' : ''}`}
                onClick={() => setTab('text')}
              >
                📋 粘贴正文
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
                      {(selectedFile.size / 1024 / 1024).toFixed(2)} MB · 点击更换文件
                    </div>
                  </div>
                ) : (
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>拖拽文件到这里，或点击选择文件</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                      支持 .pdf（原版渲染+划词标注）以及 .html / .htm / .md / .txt
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'url' && (
              <div>
                <label className="field-label">网页或论文网址</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Globe size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  <input
                    className="text-input"
                    type="text"
                    placeholder="例如 https://arxiv.org/abs/1706.03762 或任意 HTML 网页/博客链接"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    autoFocus
                  />
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                  支持任意公开 HTML 网页、论文链接及本地 file:// 路径；arXiv abs 链接会自动优先拉取 PDF（失败则自动退回 HTML 网页）。
                </div>
              </div>
            )}

            {tab === 'text' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <label className="field-label">标题（可选，留空自动提取）</label>
                  <input
                    className="text-input"
                    type="text"
                    placeholder="例如 论文标题或文章名"
                    value={rawTitle}
                    onChange={(e) => setRawTitle(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label">粘贴网页正文、Markdown 或 HTML 源码</label>
                  <textarea
                    className="text-area"
                    rows={6}
                    placeholder="适用于需要登录或有防爬虫限制的网页，直接全选复制粘贴即可..."
                    value={rawContent}
                    onChange={(e) => setRawContent(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>
            )}

            <div>
              <label className="field-label">本次初始阅读提示词（默认沿用全局设置）</label>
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
              <span>导入完成后立即用 Gemini 自动开始首轮精读</span>
            </label>

            {error && <div className="error-banner">{error}</div>}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose} disabled={loading}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 size={14} className="spin" />
                  正在解析导入...
                </>
              ) : (
                '导入并开始阅读'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
