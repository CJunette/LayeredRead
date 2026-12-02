import React, { useState } from 'react';
import { Check, Copy, RefreshCw, X } from 'lucide-react';
import { api } from '../api';
import type { AppSettings, AuthStatus } from '../types';

interface SettingsModalProps {
  settings: AppSettings;
  authStatus: AuthStatus | null;
  onClose: () => void;
  onSaved: (settings: AppSettings) => void;
  onRefreshAuth: () => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  authStatus,
  onClose,
  onSaved,
  onRefreshAuth,
}) => {
  const [defaultPrompt, setDefaultPrompt] = useState(settings.default_prompt);
  const [geminiModel, setGeminiModel] = useState(settings.gemini_model);
  const [saving, setSaving] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const models = authStatus?.available_models || [];

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateSettings({
        default_prompt: defaultPrompt,
        gemini_model: geminiModel,
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckAuth = async () => {
    setCheckingAuth(true);
    try {
      await onRefreshAuth();
    } finally {
      setCheckingAuth(false);
    }
  };

  const handleCopyCmd = () => {
    if (!authStatus?.login_command) return;
    navigator.clipboard.writeText(authStatus.login_command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>默认阅读提示词与账号授权设置</span>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {/* Auth status box */}
          <div
            style={{
              padding: 12,
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: authStatus?.authenticated ? '#f0fdf4' : '#fffbeb',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <strong style={{ fontSize: 13 }}>
                {authStatus?.authenticated
                  ? '✅ Antigravity / Gemini Pro 账号已授权就绪'
                  : '⚠️ 尚未检测到 Antigravity / Google 账号登录态'}
              </strong>
              <button className="btn" style={{ height: 26, fontSize: 12 }} onClick={handleCheckAuth} disabled={checkingAuth}>
                <RefreshCw size={12} />
                重新检测
              </button>
            </div>

            {authStatus?.authenticated ? (
              <div style={{ fontSize: 12.5, color: '#166534' }}>
                授权引擎：官方 Antigravity CLI（`agy`）· 共享本机系统钥匙串 Google 账号登录（无需 API Key），已检测到 {models.length} 个可用模型。
              </div>
            ) : (
              <div style={{ fontSize: 12.5, color: '#92400e', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span>
                  请在终端运行下方命令启动 Antigravity CLI 并完成 Google 登录，随后点击“重新检测”：
                </span>
                <div className="code-box">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {authStatus?.login_command || 'bash scripts/login_gemini.sh'}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 24, fontSize: 11.5, background: '#27272a', color: '#fff', borderColor: '#3f3f46' }}
                    onClick={handleCopyCmd}
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="field-label">推理模型选择</label>
            {models.length > 0 ? (
              <select
                className="text-input"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
              >
                <option value="">账号默认模型（自动选择）</option>
                {models.map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.label} ({m.slug})
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="text-input"
                placeholder="留空则使用账号默认模型（例如 gemini-4-neon-high 或 gemini-3.8-flash-high）"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
              />
            )}
          </div>

          <div>
            <label className="field-label">全局默认阅读提示词</label>
            <textarea
              className="text-area"
              rows={9}
              value={defaultPrompt}
              onChange={(e) => setDefaultPrompt(e.target.value)}
            />
          </div>

          {error && <div className="error-banner">{error}</div>}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? '保存中...' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  );
};
