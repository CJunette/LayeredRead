import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FolderOpen,
  Loader2,
  LogOut,
  RefreshCw,
  Settings2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { GDriveExportResult, GDriveStatus } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface ExportMarkdownModalProps {
  docId: string;
  docTitle: string;
  mode?: 'reading' | 'notes';
  onClose: () => void;
}

export const ExportMarkdownModal: React.FC<ExportMarkdownModalProps> = ({
  docId,
  docTitle,
  mode = 'reading',
  onClose,
}) => {
  const { lang, t } = useI18n();
  const [markdown, setMarkdown] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'source' | 'preview'>('source');
  const [copied, setCopied] = useState(false);

  // Google Drive cloud export state
  const [gdriveStatus, setGdriveStatus] = useState<GDriveStatus | null>(null);
  const [showDriveSetup, setShowDriveSetup] = useState(false);
  const [driveSaving, setDriveSaving] = useState(false);
  const [driveLoggingIn, setDriveLoggingIn] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveResult, setDriveResult] = useState<GDriveExportResult | null>(null);

  // One-time OAuth config form
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [folderName, setFolderName] = useState('LayeredRead');
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  const jsonFileRef = useRef<HTMLInputElement>(null);
  const autoUploadAfterLoginRef = useRef(false);
  const loginPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (loginPollRef.current) clearInterval(loginPollRef.current);
    };
  }, []);

  const refreshDriveStatus = useCallback(async () => {
    try {
      const st = await api.getGDriveStatus();
      setGdriveStatus(st);
      setFolderName(st.folder_name || 'LayeredRead');
      return st;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    refreshDriveStatus();
  }, [refreshDriveStatus]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDriveResult(null);
    setDriveError(null);
    const fetcher =
      mode === 'notes'
        ? api.fetchExportNotesMarkdown(docId, lang)
        : api.fetchExportMarkdown(docId, lang);
    fetcher
      .then((text) => {
        if (!cancelled) setMarkdown(text);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Export failed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docId, lang, mode]);

  const performDriveUpload = useCallback(async () => {
    setDriveSaving(true);
    setDriveError(null);
    setDriveResult(null);
    try {
      const res = await api.exportToGDrive(docId, {
        mode,
        lang,
        folder_name: folderName.trim() || undefined,
      });
      setDriveResult(res);
      setShowDriveSetup(false);
      await refreshDriveStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setDriveError(msg);
      await refreshDriveStatus();
    } finally {
      setDriveSaving(false);
    }
  }, [docId, folderName, lang, mode, refreshDriveStatus]);

  // Listen for OAuth web popup callback completion
  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const data = e.data;
      if (!data || data.type !== 'layeredread_gdrive_auth') return;
      setDriveLoggingIn(false);
      if (data.ok) {
        setDriveError(null);
        setShowDriveSetup(false);
        await refreshDriveStatus();
        if (autoUploadAfterLoginRef.current) {
          autoUploadAfterLoginRef.current = false;
          performDriveUpload();
        }
      } else {
        autoUploadAfterLoginRef.current = false;
        setDriveError(data.error || 'Google Drive sign-in failed');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [performDriveUpload, refreshDriveStatus]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const openGoogleLoginPopup = async (autoUpload: boolean, preferInstant = true) => {
    setDriveError(null);
    autoUploadAfterLoginRef.current = autoUpload;
    if (loginPollRef.current) {
      clearInterval(loginPollRef.current);
      loginPollRef.current = null;
    }

    const w = 520;
    const h = 660;
    const left = Math.max(40, Math.round(window.screenX + (window.outerWidth - w) / 2));
    const top = Math.max(40, Math.round(window.screenY + (window.outerHeight - h) / 2));

    // Instant 1-click Google web login (no Google Cloud Console needed!)
    if (preferInstant) {
      // Open popup synchronously inside user click so browser never blocks it
      const popup = window.open(
        'about:blank',
        'layeredread_gdrive_oauth',
        `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
      );
      if (!popup) {
        autoUploadAfterLoginRef.current = false;
        setDriveError(t.gdrivePopupBlocked);
        return;
      }
      setDriveLoggingIn(true);
      try {
        const { session_id, auth_url } = await api.startInstantGDriveLogin();
        popup.location.href = auth_url;

        loginPollRef.current = setInterval(async () => {
          try {
            const st = await api.getInstantGDriveLoginStatus(session_id);
            if (st.status === 'done' && st.connected) {
              if (loginPollRef.current) clearInterval(loginPollRef.current);
              loginPollRef.current = null;
              setDriveLoggingIn(false);
              setShowDriveSetup(false);
              await refreshDriveStatus();
              if (autoUploadAfterLoginRef.current) {
                autoUploadAfterLoginRef.current = false;
                performDriveUpload();
              }
            } else if (st.status === 'error') {
              if (loginPollRef.current) clearInterval(loginPollRef.current);
              loginPollRef.current = null;
              setDriveLoggingIn(false);
              autoUploadAfterLoginRef.current = false;
              setDriveError(st.error || 'Google Drive sign-in failed');
            } else if (popup.closed) {
              // Give rclone 1.5s grace in case redirect just finished as popup closed
              setTimeout(async () => {
                try {
                  const finalSt = await api.getInstantGDriveLoginStatus(session_id);
                  if (loginPollRef.current) clearInterval(loginPollRef.current);
                  loginPollRef.current = null;
                  setDriveLoggingIn(false);
                  if (finalSt.connected) {
                    setShowDriveSetup(false);
                    await refreshDriveStatus();
                    if (autoUploadAfterLoginRef.current) {
                      autoUploadAfterLoginRef.current = false;
                      performDriveUpload();
                    }
                  } else {
                    autoUploadAfterLoginRef.current = false;
                  }
                } catch {
                  setDriveLoggingIn(false);
                }
              }, 1200);
            }
          } catch {
            // transient poll error, retry next tick
          }
        }, 700);
      } catch (err) {
        popup.close();
        setDriveLoggingIn(false);
        autoUploadAfterLoginRef.current = false;
        setDriveError(err instanceof Error ? err.message : 'Failed to start Google sign-in');
      }
      return;
    }

    // Fallback: custom Google Cloud OAuth 2.0 web login
    const popup = window.open(
      api.gdriveLoginUrl(),
      'layeredread_gdrive_oauth',
      `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
    );
    if (!popup) {
      autoUploadAfterLoginRef.current = false;
      setDriveError(t.gdrivePopupBlocked);
      return;
    }
    setDriveLoggingIn(true);
    loginPollRef.current = setInterval(() => {
      if (popup.closed) {
        if (loginPollRef.current) clearInterval(loginPollRef.current);
        loginPollRef.current = null;
        setDriveLoggingIn(false);
      }
    }, 500);
  };

  const handleClickSaveToDrive = async () => {
    setDriveError(null);
    const st = gdriveStatus || (await refreshDriveStatus());
    if (!st || !st.configured) {
      setShowDriveSetup(true);
      return;
    }
    if (!st.connected) {
      await openGoogleLoginPopup(true, Boolean(st.instant_login_ready));
      return;
    }
    await performDriveUpload();
  };

  const handleSaveConfig = async (andLogin: boolean) => {
    setSavingConfig(true);
    setDriveError(null);
    try {
      const updated = await api.updateGDriveConfig({
        client_id: clientId.trim() || undefined,
        client_secret: clientSecret.trim() || undefined,
        folder_name: folderName.trim() || 'LayeredRead',
      });
      setGdriveStatus(updated);
      setClientId('');
      setClientSecret('');
      if (andLogin) {
        if (!updated.configured) {
          setDriveError('请先填写 Client ID 与 Client Secret，或导入 client_secret.json');
        } else {
          openGoogleLoginPopup(true, false);
        }
      } else {
        setShowDriveSetup(false);
      }
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Save config failed');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleImportClientJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSavingConfig(true);
    setDriveError(null);
    try {
      const text = await file.text();
      const updated = await api.updateGDriveConfig({
        client_json: text,
        folder_name: folderName.trim() || 'LayeredRead',
      });
      setGdriveStatus(updated);
      openGoogleLoginPopup(true);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Invalid JSON file');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDisconnectDrive = async () => {
    setDriveError(null);
    setDriveResult(null);
    const st = await api.disconnectGDrive();
    setGdriveStatus(st);
  };

  const handleCopyRedirect = () => {
    const uri = gdriveStatus?.redirect_uri || `${window.location.origin}/api/gdrive/callback`;
    navigator.clipboard.writeText(uri).catch(() => {});
    setCopiedRedirect(true);
    setTimeout(() => setCopiedRedirect(false), 1800);
  };

  const handleCopy = async () => {
    if (!markdown) return;
    try {
      await navigator.clipboard.writeText(markdown);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = markdown;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    window.location.href =
      mode === 'notes'
        ? api.exportNotesMarkdownUrl(docId, lang)
        : api.exportMarkdownUrl(docId, lang);
  };

  const lineCount = markdown ? markdown.split('\n').length : 0;
  const redirectUri = gdriveStatus?.redirect_uri || `${window.location.origin}/api/gdrive/callback`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card export-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span>{mode === 'notes' ? t.exportNotesModalTitle : t.exportModalTitle}</span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 400,
                color: 'var(--text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {docTitle}
              {!loading && !error ? ` · ${t.exportStats(markdown.length, lineCount)}` : ''}
            </span>
          </div>

          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="export-modal-toolbar">
          <div className="tab-row" style={{ width: 220 }}>
            <button
              type="button"
              className={`tab-btn ${viewMode === 'source' ? 'active' : ''}`}
              onClick={() => setViewMode('source')}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
            >
              <FileCode2 size={13} />
              {t.tabSource}
            </button>
            <button
              type="button"
              className={`tab-btn ${viewMode === 'preview' ? 'active' : ''}`}
              onClick={() => setViewMode('preview')}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
            >
              <Eye size={13} />
              {t.tabPreview}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn"
              disabled={loading || !!error || !markdown}
              onClick={handleDownload}
            >
              <Download size={14} />
              {t.downloadMdBtn}
            </button>
            <button
              type="button"
              className="btn btn-gdrive"
              disabled={loading || !!error || !markdown || driveSaving || driveLoggingIn}
              onClick={handleClickSaveToDrive}
            >
              {driveSaving || driveLoggingIn ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <CloudUpload size={14} />
              )}
              {driveSaving
                ? t.gdriveSavingBtn
                : driveLoggingIn
                ? t.gdriveLoggingInBtn
                : t.gdriveSaveBtn}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || !!error || !markdown}
              onClick={handleCopy}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? t.copiedMdBtn : t.copyMdBtn}
            </button>
          </div>
        </div>

        {/* Connected Google Drive account status strip */}
        {gdriveStatus?.connected && (
          <div className="gdrive-status-bar">
            <div className="gdrive-status-left">
              <Cloud size={13} style={{ color: '#059669', flexShrink: 0 }} />
              <span>
                {t.gdriveConnectedLabel(
                  gdriveStatus.account_email || 'Google Account',
                  gdriveStatus.folder_name || 'LayeredRead'
                )}
              </span>
            </div>
            <div className="gdrive-status-actions">
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={() => openGoogleLoginPopup(false, Boolean(gdriveStatus?.instant_login_ready))}
              >
                <RefreshCw size={11} />
                {t.gdriveSwitchAccount}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={() => setShowDriveSetup((v) => !v)}
              >
                <Settings2 size={11} />
                {t.gdriveConfigBtn}
              </button>
              <button
                type="button"
                className="btn btn-danger-ghost"
                style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                onClick={handleDisconnectDrive}
              >
                <LogOut size={11} />
                {t.gdriveDisconnect}
              </button>
            </div>
          </div>
        )}

        {/* Inline OAuth setup drawer (first-time setup or folder/client editing) */}
        {showDriveSetup && (
          <div className="gdrive-setup-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong style={{ fontSize: 13, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Cloud size={15} style={{ color: '#2563eb' }} />
                {t.gdriveSetupTitle}
              </strong>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                style={{ width: 22, height: 22 }}
                onClick={() => setShowDriveSetup(false)}
              >
                <X size={13} />
              </button>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              {t.gdriveSetupDesc}{' '}
              <a
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'var(--accent)', fontWeight: 500 }}
              >
                Google Cloud Console ↗
              </a>
            </div>

            <div className="gdrive-redirect-row">
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{t.gdriveRedirectLabel}</span>
              <div className="code-box" style={{ padding: '6px 10px', fontSize: 11.5 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {redirectUri}
                </span>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 22, fontSize: 11, background: '#27272a', color: '#fff', borderColor: '#3f3f46' }}
                  onClick={handleCopyRedirect}
                >
                  {copiedRedirect ? <Check size={11} /> : <Copy size={11} />}
                  {copiedRedirect ? t.copiedShort : t.copyShort}
                </button>
              </div>
            </div>

            <div className="gdrive-form-grid">
              <input
                type="text"
                className="text-input"
                style={{ height: 32, fontSize: 12 }}
                placeholder={
                  gdriveStatus?.client_id_hint
                    ? `${t.gdriveClientIdPlaceholder} (${gdriveStatus.client_id_hint})`
                    : t.gdriveClientIdPlaceholder
                }
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
              <input
                type="password"
                className="text-input"
                style={{ height: 32, fontSize: 12 }}
                placeholder={t.gdriveClientSecretPlaceholder}
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <FolderOpen size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                <input
                  type="text"
                  className="text-input"
                  style={{ height: 32, fontSize: 12 }}
                  placeholder={t.gdriveFolderLabel}
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <input
                  ref={jsonFileRef}
                  type="file"
                  accept=".json,application/json"
                  style={{ display: 'none' }}
                  onChange={handleImportClientJson}
                />
                <button
                  type="button"
                  className="btn"
                  style={{ height: 30, fontSize: 12 }}
                  disabled={savingConfig}
                  onClick={() => jsonFileRef.current?.click()}
                >
                  <Upload size={13} />
                  {t.gdriveUploadJsonBtn}
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                {gdriveStatus?.configured && (
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 30, fontSize: 12 }}
                    disabled={savingConfig}
                    onClick={() => handleSaveConfig(false)}
                  >
                    {t.gdriveSaveConfigOnlyBtn}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 30, fontSize: 12 }}
                  disabled={savingConfig || (!gdriveStatus?.configured && (!clientId.trim() || !clientSecret.trim()))}
                  onClick={() => handleSaveConfig(true)}
                >
                  <CloudUpload size={13} />
                  {t.gdriveSaveAndLoginBtn}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Upload result / error feedback */}
        {driveResult && (
          <div className="gdrive-success-banner">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <Check size={14} style={{ color: '#059669', flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {t.gdriveSavedMsg(driveResult.folder_name, driveResult.name, driveResult.updated)}
              </span>
            </span>
            <a
              href={driveResult.web_view_link}
              target="_blank"
              rel="noopener noreferrer"
              className="gdrive-open-link"
            >
              {t.gdriveOpenLink}
              <ExternalLink size={12} />
            </a>
          </div>
        )}

        {driveError && (
          <div style={{ padding: '0 18px', marginTop: 10 }}>
            <div className="error-banner">{driveError}</div>
          </div>
        )}

        <div className="export-modal-content">
          {loading ? (
            <div className="empty-state">
              <Loader2 size={22} className="spin" style={{ color: 'var(--accent)' }} />
              <span style={{ fontSize: 13 }}>{t.exportLoading}</span>
            </div>
          ) : error ? (
            <div className="error-banner">{error}</div>
          ) : viewMode === 'source' ? (
            <textarea
              className="export-md-textarea"
              value={markdown}
              readOnly
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
            />
          ) : (
            <div className="export-md-preview">
              <MarkdownContent content={markdown} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
