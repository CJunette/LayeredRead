import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Settings2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { GDriveExportResult, GDriveFolderItem, GDriveStatus } from '../types';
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

  // Interactive Google Drive Save Picker (folder browser + custom filename)
  const [showDrivePicker, setShowDrivePicker] = useState(false);
  const [pickerPath, setPickerPath] = useState('');
  const [pickerFolders, setPickerFolders] = useState<GDriveFolderItem[]>([]);
  const [pickerLoadingFolders, setPickerLoadingFolders] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerFilename, setPickerFilename] = useState('');
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Optional custom OAuth config form
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [folderName, setFolderName] = useState('');
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  const jsonFileRef = useRef<HTMLInputElement>(null);
  const openPickerAfterLoginRef = useRef(false);
  const loginPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const defaultFilename = useMemo(() => {
    const safeBase = docTitle.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 80) || 'layeredread';
    const suffix =
      mode === 'notes'
        ? lang === 'en'
          ? 'annotated-notes.md'
          : '标注笔记.md'
        : lang === 'en'
        ? 'layered-notes.md'
        : '分层阅读笔记.md';
    return `${safeBase}-${suffix}`;
  }, [docTitle, mode, lang]);

  useEffect(() => {
    return () => {
      if (loginPollRef.current) clearInterval(loginPollRef.current);
    };
  }, []);

  const refreshDriveStatus = useCallback(async () => {
    try {
      const st = await api.getGDriveStatus();
      setGdriveStatus(st);
      setFolderName(st.folder_name || '');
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

  const loadDriveFolders = useCallback(async (targetPath: string) => {
    setPickerLoadingFolders(true);
    setPickerError(null);
    try {
      const res = await api.listGDriveFolders(targetPath);
      setPickerPath(res.path);
      setPickerFolders(res.folders);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : 'Failed to load folders');
      setPickerFolders([]);
    } finally {
      setPickerLoadingFolders(false);
    }
  }, []);

  const openDriveSavePicker = useCallback(
    (initialPath?: string) => {
      const startPath = initialPath ?? gdriveStatus?.folder_name ?? '';
      setPickerFilename(defaultFilename);
      setShowNewFolderInput(false);
      setNewFolderName('');
      setPickerError(null);
      setDriveError(null);
      setShowDriveSetup(false);
      setShowDrivePicker(true);
      loadDriveFolders(startPath);
    },
    [defaultFilename, gdriveStatus?.folder_name, loadDriveFolders]
  );

  const handleConfirmDriveUpload = async () => {
    const cleanName = pickerFilename.trim();
    if (!cleanName) return;
    setDriveSaving(true);
    setPickerError(null);
    setDriveError(null);
    setDriveResult(null);
    try {
      const res = await api.exportToGDrive(docId, {
        mode,
        lang,
        folder_name: pickerPath,
        filename: cleanName,
      });
      setDriveResult(res);
      setShowDrivePicker(false);
      await refreshDriveStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setPickerError(msg);
      await refreshDriveStatus();
    } finally {
      setDriveSaving(false);
    }
  };

  const handleCreateSubfolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setCreatingFolder(true);
    setPickerError(null);
    try {
      const created = await api.createGDriveFolder(pickerPath, trimmed);
      setNewFolderName('');
      setShowNewFolderInput(false);
      await loadDriveFolders(created.path);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : 'Failed to create folder');
    } finally {
      setCreatingFolder(false);
    }
  };

  // Listen for custom OAuth web popup callback completion
  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const data = e.data;
      if (!data || data.type !== 'layeredread_gdrive_auth') return;
      setDriveLoggingIn(false);
      if (data.ok) {
        setDriveError(null);
        setShowDriveSetup(false);
        const st = await refreshDriveStatus();
        if (openPickerAfterLoginRef.current) {
          openPickerAfterLoginRef.current = false;
          openDriveSavePicker(st?.folder_name || '');
        }
      } else {
        openPickerAfterLoginRef.current = false;
        setDriveError(data.error || 'Google Drive sign-in failed');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [openDriveSavePicker, refreshDriveStatus]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (showDrivePicker) {
          setShowDrivePicker(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, showDrivePicker]);

  const openGoogleLoginPopup = async (openPickerAfter: boolean, preferInstant = true) => {
    setDriveError(null);
    openPickerAfterLoginRef.current = openPickerAfter;
    if (loginPollRef.current) {
      clearInterval(loginPollRef.current);
      loginPollRef.current = null;
    }

    const w = 520;
    const h = 660;
    const left = Math.max(40, Math.round(window.screenX + (window.outerWidth - w) / 2));
    const top = Math.max(40, Math.round(window.screenY + (window.outerHeight - h) / 2));

    if (preferInstant) {
      const popup = window.open(
        'about:blank',
        'layeredread_gdrive_oauth',
        `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
      );
      if (!popup) {
        openPickerAfterLoginRef.current = false;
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
              const refreshed = await refreshDriveStatus();
              if (openPickerAfterLoginRef.current) {
                openPickerAfterLoginRef.current = false;
                openDriveSavePicker(refreshed?.folder_name || '');
              }
            } else if (st.status === 'error') {
              if (loginPollRef.current) clearInterval(loginPollRef.current);
              loginPollRef.current = null;
              setDriveLoggingIn(false);
              openPickerAfterLoginRef.current = false;
              setDriveError(st.error || 'Google Drive sign-in failed');
            } else if (popup.closed) {
              setTimeout(async () => {
                try {
                  const finalSt = await api.getInstantGDriveLoginStatus(session_id);
                  if (loginPollRef.current) clearInterval(loginPollRef.current);
                  loginPollRef.current = null;
                  setDriveLoggingIn(false);
                  if (finalSt.connected) {
                    setShowDriveSetup(false);
                    const refreshed = await refreshDriveStatus();
                    if (openPickerAfterLoginRef.current) {
                      openPickerAfterLoginRef.current = false;
                      openDriveSavePicker(refreshed?.folder_name || '');
                    }
                  } else {
                    openPickerAfterLoginRef.current = false;
                  }
                } catch {
                  setDriveLoggingIn(false);
                }
              }, 1200);
            }
          } catch {
            // transient poll error
          }
        }, 700);
      } catch (err) {
        popup.close();
        setDriveLoggingIn(false);
        openPickerAfterLoginRef.current = false;
        setDriveError(err instanceof Error ? err.message : 'Failed to start Google sign-in');
      }
      return;
    }

    const popup = window.open(
      api.gdriveLoginUrl(),
      'layeredread_gdrive_oauth',
      `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
    );
    if (!popup) {
      openPickerAfterLoginRef.current = false;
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
    openDriveSavePicker(st.folder_name || '');
  };

  const handleSaveConfig = async (andLogin: boolean) => {
    setSavingConfig(true);
    setDriveError(null);
    try {
      const updated = await api.updateGDriveConfig({
        client_id: clientId.trim() || undefined,
        client_secret: clientSecret.trim() || undefined,
        folder_name: folderName.trim(),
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
        folder_name: folderName.trim(),
      });
      setGdriveStatus(updated);
      openGoogleLoginPopup(true, false);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Invalid JSON file');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDisconnectDrive = async () => {
    setDriveError(null);
    setDriveResult(null);
    setShowDrivePicker(false);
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
  const pathSegments = pickerPath ? pickerPath.split('/').filter(Boolean) : [];
  const previewFullPath = `${t.gdriveMyDriveRoot}${pickerPath ? ` / ${pickerPath.split('/').join(' / ')}` : ''} / ${
    pickerFilename.trim() || defaultFilename
  }`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card export-modal-card" style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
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
                  gdriveStatus.folder_name || ''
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
              {!gdriveStatus.instant_login_ready && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                  onClick={() => setShowDriveSetup((v) => !v)}
                >
                  <Settings2 size={11} />
                  {t.gdriveConfigBtn}
                </button>
              )}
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

        {/* Fallback custom OAuth setup drawer (only if rclone unavailable) */}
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

        {/* Google Drive Interactive Directory & Filename Picker Overlay */}
        {showDrivePicker && (
          <div className="gdrive-picker-overlay" onClick={() => !driveSaving && setShowDrivePicker(false)}>
            <div className="gdrive-picker-card" onClick={(e) => e.stopPropagation()}>
              <div className="gdrive-picker-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <CloudUpload size={16} style={{ color: '#2563eb', flexShrink: 0 }} />
                  <span style={{ fontWeight: 650, fontSize: 14 }}>{t.gdrivePickerTitle}</span>
                  {gdriveStatus?.account_email && (
                    <span className="gdrive-account-chip">{gdriveStatus.account_email}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  style={{ width: 26, height: 26 }}
                  disabled={driveSaving}
                  onClick={() => setShowDrivePicker(false)}
                >
                  <X size={14} />
                </button>
              </div>

              <div className="gdrive-picker-body">
                {/* Custom filename input */}
                <div>
                  <label className="field-label" style={{ marginBottom: 4 }}>
                    {t.gdrivePickerFilenameLabel}
                  </label>
                  <input
                    type="text"
                    className="text-input"
                    value={pickerFilename}
                    onChange={(e) => setPickerFilename(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                        e.preventDefault();
                        handleConfirmDriveUpload();
                      }
                    }}
                  />
                </div>

                {/* Folder browser */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minHeight: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <label className="field-label" style={{ marginBottom: 0 }}>
                      {t.gdrivePickerLocationLabel}
                    </label>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 24, padding: '0 7px', fontSize: 11.5 }}
                        disabled={pickerLoadingFolders}
                        onClick={() => loadDriveFolders(pickerPath)}
                      >
                        <RefreshCw size={11} className={pickerLoadingFolders ? 'spin' : ''} />
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 24, padding: '0 8px', fontSize: 11.5 }}
                        onClick={() => setShowNewFolderInput((v) => !v)}
                      >
                        <FolderPlus size={12} />
                        {t.gdriveNewFolderBtn}
                      </button>
                    </div>
                  </div>

                  {/* Breadcrumbs */}
                  <div className="gdrive-breadcrumbs">
                    <button
                      type="button"
                      className={`gdrive-crumb-btn ${pathSegments.length === 0 ? 'current' : ''}`}
                      onClick={() => loadDriveFolders('')}
                    >
                      <HardDrive size={12} />
                      {t.gdriveMyDriveRoot}
                    </button>
                    {pathSegments.map((seg, idx) => {
                      const target = pathSegments.slice(0, idx + 1).join('/');
                      const isLast = idx === pathSegments.length - 1;
                      return (
                        <React.Fragment key={target}>
                          <ChevronRight size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                          <button
                            type="button"
                            className={`gdrive-crumb-btn ${isLast ? 'current' : ''}`}
                            onClick={() => loadDriveFolders(target)}
                          >
                            {seg}
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {/* Inline new folder row */}
                  {showNewFolderInput && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        type="text"
                        className="text-input"
                        style={{ height: 30, fontSize: 12.5, padding: '0 9px' }}
                        placeholder={t.gdriveNewFolderPlaceholder}
                        value={newFolderName}
                        autoFocus
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                            e.preventDefault();
                            handleCreateSubfolder();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ height: 30, fontSize: 12, flexShrink: 0 }}
                        disabled={!newFolderName.trim() || creatingFolder}
                        onClick={handleCreateSubfolder}
                      >
                        {creatingFolder ? <Loader2 size={12} className="spin" /> : t.gdriveCreateBtn}
                      </button>
                    </div>
                  )}

                  {/* Folder list */}
                  <div className="gdrive-folder-list">
                    {pickerLoadingFolders ? (
                      <div className="gdrive-folder-empty">
                        <Loader2 size={16} className="spin" style={{ color: '#2563eb' }} />
                        <span>{t.gdriveLoadingFolders}</span>
                      </div>
                    ) : pickerFolders.length === 0 ? (
                      <div className="gdrive-folder-empty">{t.gdriveEmptyFolders}</div>
                    ) : (
                      pickerFolders.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className="gdrive-folder-row"
                          onClick={() => loadDriveFolders(f.path)}
                        >
                          <Folder size={15} style={{ color: '#3b82f6', flexShrink: 0 }} />
                          <span className="gdrive-folder-name">{f.name}</span>
                          <ChevronRight size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {pickerError && <div className="error-banner">{pickerError}</div>}
              </div>

              <div className="gdrive-picker-footer">
                <div className="gdrive-target-preview" title={previewFullPath}>
                  <FolderOpen size={13} style={{ color: '#2563eb', flexShrink: 0 }} />
                  <span>{previewFullPath}</span>
                </div>
                <div style={{ display: 'flex', gap: 7, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn"
                    disabled={driveSaving}
                    onClick={() => setShowDrivePicker(false)}
                  >
                    {t.cancelBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={driveSaving || !pickerFilename.trim()}
                    onClick={handleConfirmDriveUpload}
                  >
                    {driveSaving ? <Loader2 size={13} className="spin" /> : <CloudUpload size={13} />}
                    {driveSaving ? t.gdriveSavingBtn : t.gdriveConfirmSaveBtn}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
