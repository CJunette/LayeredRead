import React, { useCallback, useEffect, useState } from 'react';
import { Check, Cloud, Copy, LogOut, RefreshCw, X } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { AppSettings, AuthStatus, GDriveStatus } from '../types';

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
  const { t, lang } = useI18n();
  const zh = lang === 'zh';
  const [provider, setProvider] = useState('agy');
  const [providerLoaded, setProviderLoaded] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiModel, setApiModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [clearKey, setClearKey] = useState(false);
  const loadProvider = async (id?: string) => { const v=await api.getProvider(id); setProvider(v.provider); setBaseUrl(v.base_url); setApiModel(v.model); setHasKey(v.has_api_key); setApiKey(''); setClearKey(false); setProviderLoaded(true); };
  useEffect(() => { loadProvider().catch(e=>setError(e instanceof Error?e.message:String(e))); }, []);
  const [defaultPrompt, setDefaultPrompt] = useState(settings.default_prompt);
  const [geminiModel, setGeminiModel] = useState(settings.gemini_model);
  const [saving, setSaving] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gdriveStatus, setGdriveStatus] = useState<GDriveStatus | null>(null);

  const refreshDrive = useCallback(async () => {
    try {
      setGdriveStatus(await api.getGDriveStatus());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshDrive();
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data?.type === 'layeredread_gdrive_auth') {
        refreshDrive();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [refreshDrive]);

  const openDriveLogin = async () => {
    const w = 520;
    const h = 660;
    const left = Math.max(40, Math.round(window.screenX + (window.outerWidth - w) / 2));
    const top = Math.max(40, Math.round(window.screenY + (window.outerHeight - h) / 2));
    if (gdriveStatus?.instant_login_ready) {
      const popup = window.open(
        'about:blank',
        'layeredread_gdrive_oauth',
        `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
      );
      if (!popup) return;
      try {
        const { session_id, auth_url } = await api.startInstantGDriveLogin();
        popup.location.href = auth_url;
        const poll = setInterval(async () => {
          try {
            const st = await api.getInstantGDriveLoginStatus(session_id);
            if (st.status === 'done' || st.status === 'error' || popup.closed) {
              clearInterval(poll);
              await refreshDrive();
            }
          } catch {
            clearInterval(poll);
          }
        }, 800);
      } catch {
        popup.close();
      }
      return;
    }
    window.open(
      api.gdriveLoginUrl(),
      'layeredread_gdrive_oauth',
      `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
    );
  };

  const models = authStatus?.available_models || [];

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      if (!providerLoaded) throw new Error(zh?'模型服务配置尚未加载':'Model provider settings have not loaded');
      await api.updateProvider({provider, base_url:baseUrl, model:apiModel, api_key:apiKey || undefined, clear_api_key:clearKey});
      const updated = await api.updateSettings({
        default_prompt: defaultPrompt,
        gemini_model: geminiModel,
      });
      onSaved({ ...settings, ...updated });
      await onRefreshAuth();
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
          <div style={{padding:12,border:'1px solid var(--border)',borderRadius:10,display:'flex',flexDirection:'column',gap:8}}>
            <strong style={{fontSize:13}}>{zh?'模型服务':'Model provider'}</strong>
            <select className="text-input" value={provider} onChange={e=>loadProvider(e.target.value).catch(err=>setError(String(err)))}>
              <option value="agy">Antigravity CLI</option><option value="openai">OpenAI compatible API</option><option value="anthropic">Anthropic API</option>
            </select>
            {provider!=='agy' && <>
              <label className="field-label">{zh?'API 基础地址':'API base URL'}</label><input className="text-input" value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" />
              <label className="field-label">{zh?'模型名称':'Model name'}</label><input className="text-input" value={apiModel} onChange={e=>setApiModel(e.target.value)} placeholder={zh?'输入服务商提供的模型 ID':'Enter the provider model ID'} />
              <label className="field-label">API Key</label><input className="text-input" type="password" autoComplete="off" value={apiKey} onChange={e=>{setApiKey(e.target.value);setClearKey(false);}} placeholder={hasKey?(zh?'已保存；留空以保留':'Saved; leave blank to keep'):(zh?'输入 API Key':'Enter API key')} />
              {hasKey&&<label style={{fontSize:12}}><input type="checkbox" checked={clearKey} onChange={e=>setClearKey(e.target.checked)}/> {zh?'删除已保存的密钥':'Remove saved key'}</label>}
              <small style={{color:'var(--text-secondary)'}}>{zh?'密钥保存在本机 data/model_providers.json，设置了文件权限；内容会发送到上方服务地址。':'The key is stored locally in data/model_providers.json with restricted permissions. Content is sent to the configured endpoint.'}</small>
            </>}
          </div>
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
                {provider === 'agy' ? (authStatus?.authenticated ? t.authConnectedTitle : t.authDisconnectedTitle) : (zh ? 'API 配置状态' : 'API configuration status')}
              </strong>
              <button className="btn" style={{ height: 26, fontSize: 12 }} onClick={handleCheckAuth} disabled={checkingAuth}>
                <RefreshCw size={12} />
                {t.recheckBtn}
              </button>
            </div>

            {provider !== 'agy' ? <div style={{fontSize:12}}>{hasKey ? (zh?'已保存密钥；实际连通性以请求结果为准。':'Key saved; connectivity is checked when you send a request.') : (zh?'尚未保存密钥。':'No key saved.')}</div> : authStatus?.authenticated ? (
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

          {/* Google Drive cloud export status */}
          <div
            style={{
              padding: 12,
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: gdriveStatus?.connected ? '#f0fdf4' : 'var(--bg-paper)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Cloud size={14} style={{ color: gdriveStatus?.connected ? '#059669' : '#2563eb' }} />
                {t.gdriveSettingsCardTitle}
              </strong>
              <div style={{ display: 'flex', gap: 6 }}>
                {gdriveStatus?.configured && (
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 26, fontSize: 12 }}
                    onClick={openDriveLogin}
                  >
                    {gdriveStatus.connected ? t.gdriveSwitchAccount : t.gdriveLoginNowBtn}
                  </button>
                )}
                {gdriveStatus?.connected && (
                  <button
                    type="button"
                    className="btn btn-danger-ghost"
                    style={{ height: 26, fontSize: 12 }}
                    onClick={async () => setGdriveStatus(await api.disconnectGDrive())}
                  >
                    <LogOut size={12} />
                    {t.gdriveDisconnect}
                  </button>
                )}
              </div>
            </div>
            <div style={{ fontSize: 12, color: gdriveStatus?.connected ? '#166534' : 'var(--text-secondary)', marginTop: 6 }}>
              {gdriveStatus?.connected
                ? t.gdriveConnectedLabel(
                    gdriveStatus.account_email || 'Google Account',
                    gdriveStatus.folder_name || 'LayeredRead'
                  )
                : t.gdriveNotConnectedHint}
            </div>
          </div>

          {provider === 'agy' && <div>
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
          </div>}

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
