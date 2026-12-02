import React, { useState } from 'react';
import { Check, Copy, RefreshCw, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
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
  const { t } = useI18n();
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
      onSaved({ ...settings, ...updated });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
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
          <span>{t.settingsTitle}</span>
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
                {authStatus?.authenticated ? t.authConnectedTitle : t.authDisconnectedTitle}
              </strong>
              <button className="btn" style={{ height: 26, fontSize: 12 }} onClick={handleCheckAuth} disabled={checkingAuth}>
                <RefreshCw size={12} />
                {t.recheckBtn}
              </button>
            </div>

            {authStatus?.authenticated ? (
              <div style={{ fontSize: 12.5, color: '#166534' }}>
                {t.authConnectedDesc(models.length)}
              </div>
            ) : (
              <div style={{ fontSize: 12.5, color: '#92400e', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span>{t.authDisconnectedDesc}</span>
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
                    {copied ? t.copiedShort : t.copyShort}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="field-label">{t.modelLabel}</label>
            {models.length > 0 ? (
              <select
                className="text-input"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
              >
                <option value="">{t.modelAuto}</option>
                {models.map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.label} ({m.slug})
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="text-input"
                placeholder={t.modelInputPlaceholder}
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
              />
            )}
          </div>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <label className="field-label" style={{ marginBottom: 0 }}>
                {t.globalPromptLabel}
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                {settings.default_prompt_en && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ height: 22, fontSize: 11 }}
                    onClick={() => setDefaultPrompt(settings.default_prompt_en!)}
                  >
                    {t.useEnDefaultPrompt}
                  </button>
                )}
                {settings.default_prompt_zh && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ height: 22, fontSize: 11 }}
                    onClick={() => setDefaultPrompt(settings.default_prompt_zh!)}
                  >
                    {t.useZhDefaultPrompt}
                  </button>
                )}
              </div>
            </div>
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
            {t.cancelBtn}
          </button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? t.savingBtn : t.saveSettingsBtn}
          </button>
        </div>
      </div>
    </div>
  );
};
