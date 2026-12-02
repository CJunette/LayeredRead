import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Maximize2, MessageSquareText, Minimize2, Plus } from 'lucide-react';
import { api, streamEditNodeMessage, streamNodeChat } from './api';
import { useI18n } from './i18n';
import type {
  AppSettings,
  AuthStatus,
  DocumentFull,
  DocumentSummary,
  PendingBranchSelection,
  TreeNode,
} from './types';
import { ChatWindow } from './components/ChatWindow';
import { DocumentPane } from './components/DocumentPane';
import { ExpansionWorkspace } from './components/ExpansionWorkspace';
import { ExportMarkdownModal } from './components/ExportMarkdownModal';
import { NewDocumentModal } from './components/NewDocumentModal';
import { SelectionPopover } from './components/SelectionPopover';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';

export default function App() {
  const { lang, t } = useI18n();
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [currentDoc, setCurrentDoc] = useState<DocumentFull | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings>({ default_prompt: '', gemini_model: '' });

  const [showNewModal, setShowNewModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<PendingBranchSelection | null>(null);

  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [focusSeq, setFocusSeq] = useState(0);
  const [maximizedNodeId, setMaximizedNodeId] = useState<string | null>(null);
  const [jumpToPage, setJumpToPage] = useState<{ page: number; seq: number } | null>(null);

  // Per-node streaming state & abort controllers
  const [streamingByNode, setStreamingByNode] = useState<Record<string, string | null>>({});
  const [errorByNode, setErrorByNode] = useState<Record<string, string | null>>({});
  const abortMapRef = useRef<Map<string, AbortController>>(new Map());

  // Resizable 3-column widths (percentages: left, middle, right)
  const [colWidths, setColWidths] = useState<[number, number, number]>([30, 30, 40]);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const draggingDividerRef = useRef<0 | 1 | null>(null);

  const refreshAuth = useCallback(async () => {
    try {
      const st = await api.getAuthStatus(true);
      setAuthStatus(st);
    } catch {
      // ignore
    }
  }, []);

  const refreshDocumentsList = useCallback(async () => {
    const list = await api.listDocuments();
    setDocuments(list);
    return list;
  }, []);

  const loadDocument = useCallback(async (docId: string) => {
    const full = await api.getDocument(docId);
    setCurrentDoc(full);
    setPendingSelection(null);
    setFocusedNodeId(null);
    setMaximizedNodeId(null);
  }, []);

  const handleToggleMaximize = useCallback((nodeId: string) => {
    setMaximizedNodeId((prev) => (prev === nodeId ? null : nodeId));
  }, []);

  // Press Esc to restore a maximized conversation window (when no modal/popover is active)
  useEffect(() => {
    if (!maximizedNodeId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showNewModal && !showSettingsModal && !showExportModal && !pendingSelection) {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag !== 'TEXTAREA' && activeTag !== 'INPUT') {
          setMaximizedNodeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [maximizedNodeId, showNewModal, showSettingsModal, showExportModal, pendingSelection]);

  // Initial bootstrap
  useEffect(() => {
    (async () => {
      try {
        const [st, cfg, docs] = await Promise.all([
          api.getAuthStatus(),
          api.getSettings(),
          api.listDocuments(),
        ]);
        setAuthStatus(st);
        setSettings(cfg);
        setDocuments(docs);
        if (docs.length > 0) {
          const first = await api.getDocument(docs[0].id);
          setCurrentDoc(first);
        }
      } catch (err) {
        console.error('Bootstrap error:', err);
      }
    })();
  }, []);

  // Column resizer drag listeners
  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      const divider = draggingDividerRef.current;
      if (divider === null || !workspaceRef.current) return;
      const rect = workspaceRef.current.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / rect.width) * 100;

      setColWidths(([left, mid, right]) => {
        if (divider === 0) {
          const newLeft = Math.min(Math.max(20, pct), 55);
          const totalRest = left + mid;
          const newMid = Math.max(20, totalRest - newLeft);
          const adjustedRight = Math.max(20, 100 - newLeft - newMid);
          return [newLeft, 100 - newLeft - adjustedRight, adjustedRight];
        } else {
          const newRight = Math.min(Math.max(20, 100 - pct), 55);
          const newMid = Math.max(20, 100 - left - newRight);
          const adjustedLeft = Math.max(20, 100 - newMid - newRight);
          return [adjustedLeft, 100 - adjustedLeft - newRight, newRight];
        }
      });
    };

    const handleUp = () => {
      draggingDividerRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, []);

  const rootNode: TreeNode | null = useMemo(() => {
    if (!currentDoc) return null;
    return currentDoc.nodes.find((n) => n.parent_id === null) || currentDoc.nodes[0] || null;
  }, [currentDoc]);

  const pdfBranches = useMemo(() => {
    if (!currentDoc) return [];
    return currentDoc.nodes.filter((n) => n.source_kind === 'pdf');
  }, [currentDoc]);

  const focusNode = useCallback((nodeId: string) => {
    setFocusedNodeId(nodeId);
    setFocusSeq((s) => s + 1);
  }, []);

  const handleSendMessage = useCallback(
    async (nodeId: string, prompt: string) => {
      // Abort any existing stream on this node
      abortMapRef.current.get(nodeId)?.abort();
      const controller = new AbortController();
      abortMapRef.current.set(nodeId, controller);

      setErrorByNode((prev) => ({ ...prev, [nodeId]: null }));
      setStreamingByNode((prev) => ({ ...prev, [nodeId]: '' }));

      let accumulated = '';
      try {
        await streamNodeChat(
          nodeId,
          prompt,
          {
            onUserMessage: (userMsg) => {
              setCurrentDoc((doc) => {
                if (!doc) return doc;
                return {
                  ...doc,
                  nodes: doc.nodes.map((n) => {
                    if (n.id !== nodeId) return n;
                    const updatedTitle =
                      n.depth > 0 && n.messages.length === 0
                        ? prompt.trim().slice(0, 34) + (prompt.trim().length > 34 ? '…' : '')
                        : n.title;
                    return { ...n, title: updatedTitle, messages: [...n.messages, userMsg] };
                  }),
                };
              });
            },
            onDelta: (text) => {
              accumulated += text;
              setStreamingByNode((prev) => ({ ...prev, [nodeId]: accumulated }));
            },
            onDone: (assistantMsg) => {
              setStreamingByNode((prev) => ({ ...prev, [nodeId]: null }));
              setCurrentDoc((doc) => {
                if (!doc) return doc;
                return {
                  ...doc,
                  nodes: doc.nodes.map((n) =>
                    n.id === nodeId ? { ...n, messages: [...n.messages, assistantMsg] } : n
                  ),
                };
              });
              refreshDocumentsList().catch(() => {});
            },
            onError: (errMsg) => {
              setStreamingByNode((prev) => ({ ...prev, [nodeId]: null }));
              setErrorByNode((prev) => ({ ...prev, [nodeId]: errMsg }));
            },
          },
          controller.signal
        );
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorByNode((prev) => ({
            ...prev,
            [nodeId]: err instanceof Error ? err.message : '流式请求中断',
          }));
        }
        setStreamingByNode((prev) => ({ ...prev, [nodeId]: null }));
      } finally {
        abortMapRef.current.delete(nodeId);
      }
    },
    [refreshDocumentsList]
  );

  const handleStopStream = useCallback((nodeId: string) => {
    abortMapRef.current.get(nodeId)?.abort();
    abortMapRef.current.delete(nodeId);
    setStreamingByNode((prev) => ({ ...prev, [nodeId]: null }));
  }, []);

  const handleEditMessage = useCallback(
    async (nodeId: string, messageId: string, newPrompt: string) => {
      abortMapRef.current.get(nodeId)?.abort();
      const controller = new AbortController();
      abortMapRef.current.set(nodeId, controller);

      setErrorByNode((prev) => ({ ...prev, [nodeId]: null }));
      setStreamingByNode((prev) => ({ ...prev, [nodeId]: '' }));

      let accumulated = '';
      try {
        await streamEditNodeMessage(
          nodeId,
          messageId,
          newPrompt,
          {
            onEditedMessages: (remainingMessages, updatedTitle) => {
              setCurrentDoc((doc) => {
                if (!doc) return doc;
                return {
                  ...doc,
                  nodes: doc.nodes.map((n) =>
                    n.id === nodeId
                      ? { ...n, title: updatedTitle || n.title, messages: remainingMessages }
                      : n
                  ),
                };
              });
            },
            onDelta: (text) => {
              accumulated += text;
              setStreamingByNode((prev) => ({ ...prev, [nodeId]: accumulated }));
            },
            onDone: (assistantMsg) => {
              setStreamingByNode((prev) => ({ ...prev, [nodeId]: null }));
              setCurrentDoc((doc) => {
                if (!doc) return doc;
                return {
                  ...doc,
                  nodes: doc.nodes.map((n) =>
                    n.id === nodeId ? { ...n, messages: [...n.messages, assistantMsg] } : n
                  ),
                };
              });
              refreshDocumentsList().catch(() => {});
            },
            onError: (errMsg) => {
              setStreamingByNode((prev) => ({ ...prev, [nodeId]: null }));
              setErrorByNode((prev) => ({ ...prev, [nodeId]: errMsg }));
            },
          },
          controller.signal
        );
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorByNode((prev) => ({
            ...prev,
            [nodeId]: err instanceof Error ? err.message : '流式请求中断',
          }));
        }
        setStreamingByNode((prev) => ({ ...prev, [nodeId]: null }));
      } finally {
        abortMapRef.current.delete(nodeId);
      }
    },
    [refreshDocumentsList]
  );

  const handleDocumentCreated = useCallback(
    async (doc: DocumentFull, initialPrompt: string, autoRead: boolean) => {
      setShowNewModal(false);
      setCurrentDoc(doc);
      setFocusedNodeId(null);
      await refreshDocumentsList();
      if (autoRead) {
        const root = doc.nodes.find((n) => n.parent_id === null);
        if (root) {
          handleSendMessage(root.id, initialPrompt);
        }
      }
    },
    [handleSendMessage, refreshDocumentsList]
  );

  const handleDeleteDocument = useCallback(
    async (docId: string) => {
      if (!window.confirm(t.confirmDeleteDoc)) return;
      await api.deleteDocument(docId);
      const list = await refreshDocumentsList();
      if (list.length > 0) {
        await loadDocument(list[0].id);
      } else {
        setCurrentDoc(null);
      }
    },
    [loadDocument, refreshDocumentsList, t.confirmDeleteDoc]
  );

  const handleToggleNodeOpen = useCallback(async (nodeId: string, nextOpen: boolean) => {
    setCurrentDoc((doc) => {
      if (!doc) return doc;
      return {
        ...doc,
        nodes: doc.nodes.map((n) => (n.id === nodeId ? { ...n, is_open: nextOpen } : n)),
      };
    });
    try {
      await api.updateNode(nodeId, { is_open: nextOpen });
    } catch {
      // revert on failure
    }
  }, []);

  const handleToggleAllBranches = useCallback(
    async (open: boolean) => {
      if (!currentDoc) return;
      const targets = currentDoc.nodes.filter((n) => n.depth > 0 && n.is_open !== open);
      if (!targets.length) return;
      setCurrentDoc((doc) => {
        if (!doc) return doc;
        return {
          ...doc,
          nodes: doc.nodes.map((n) => (n.depth > 0 ? { ...n, is_open: open } : n)),
        };
      });
      await Promise.all(targets.map((n) => api.updateNode(n.id, { is_open: open }).catch(() => {})));
    },
    [currentDoc]
  );

  const handleDeleteNode = useCallback(
    async (nodeId: string) => {
      if (!currentDoc) return;
      const hasChildren = currentDoc.nodes.some((n) => n.parent_id === nodeId);
      const msg = hasChildren ? t.confirmDeleteNodeWithChildren : t.confirmDeleteNode;
      if (!window.confirm(msg)) return;

      await api.deleteNode(nodeId);
      const updated = await api.getDocument(currentDoc.id);
      setCurrentDoc(updated);
      refreshDocumentsList().catch(() => {});
    },
    [currentDoc, refreshDocumentsList]
  );

  const handleConfirmBranchSelection = useCallback(
    async (question: string) => {
      if (!currentDoc || !pendingSelection) return;
      const sel = pendingSelection;
      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();

      const shortTitle = question.trim().slice(0, 34) + (question.trim().length > 34 ? '…' : '');
      const newNode = await api.createBranchNode(currentDoc.id, {
        parent_id: sel.parentNodeId,
        parent_message_id: sel.parentMessageId,
        source_kind: sel.sourceKind,
        quote_text: sel.quoteText,
        quote_meta: sel.quoteMeta,
        title: shortTitle,
      });

      setCurrentDoc((doc) => {
        if (!doc) return doc;
        return { ...doc, nodes: [...doc.nodes, newNode] };
      });
      setMaximizedNodeId(null);
      focusNode(newNode.id);
      refreshDocumentsList().catch(() => {});
      handleSendMessage(newNode.id, question);
    },
    [currentDoc, focusNode, handleSendMessage, pendingSelection, refreshDocumentsList]
  );

  const handleOpenAndFocusBranch = useCallback(
    (nodeId: string) => {
      if (!currentDoc) return;
      const target = currentDoc.nodes.find((n) => n.id === nodeId);
      if (target && !target.is_open) {
        handleToggleNodeOpen(nodeId, true);
      }
      setMaximizedNodeId((prev) => (prev && prev !== nodeId ? null : prev));
      focusNode(nodeId);
    },
    [currentDoc, focusNode, handleToggleNodeOpen]
  );

  const handleExportMarkdown = useCallback(() => {
    if (!currentDoc) return;
    setShowExportModal(true);
  }, [currentDoc]);

  const handleChangeModel = useCallback(async (modelSlug: string) => {
    setSettings((prev) => ({ ...prev, gemini_model: modelSlug }));
    try {
      const updated = await api.updateSettings({ gemini_model: modelSlug });
      setSettings(updated);
    } catch {
      // ignore
    }
  }, []);

  return (
    <>
      <TopBar
        documents={documents}
        currentDocId={currentDoc?.id || null}
        authStatus={authStatus}
        currentModel={settings.gemini_model}
        onChangeModel={handleChangeModel}
        onSelectDoc={loadDocument}
        onDeleteDoc={handleDeleteDocument}
        onOpenNewDoc={() => setShowNewModal(true)}
        onOpenSettings={() => setShowSettingsModal(true)}
        onExportMarkdown={handleExportMarkdown}
      />

      {!currentDoc || !rootNode ? (
        <main className="workspace" style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div className="empty-state" style={{ maxWidth: 480 }}>
            <div className="empty-icon">
              <BookOpen size={26} />
            </div>
            <h2 style={{ margin: '4px 0', fontSize: 19, color: 'var(--text-main)' }}>
              {t.welcomeTitle}
            </h2>
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.7 }}>
              {t.welcomeDesc}
            </p>
            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
              <button className="btn btn-primary" style={{ height: 38, padding: '0 16px' }} onClick={() => setShowNewModal(true)}>
                <Plus size={15} />
                {t.importFirstBtn}
              </button>
              {!authStatus?.authenticated && (
                <button className="btn" style={{ height: 38 }} onClick={() => setShowSettingsModal(true)}>
                  {t.setupAuthBtn}
                </button>
              )}
            </div>
          </div>
        </main>
      ) : (
        <main className="workspace" ref={workspaceRef}>
          {/* Left Column: Persistent Document / PDF Pane */}
          <div style={{ width: `${colWidths[0]}%`, height: '100%', display: 'flex', flexDirection: 'column', minWidth: 240 }}>
            <DocumentPane
              document={currentDoc}
              pdfBranches={pdfBranches}
              focusedNodeId={focusedNodeId}
              jumpToPage={jumpToPage}
              onSelectPdfText={(sel) =>
                setPendingSelection({
                  ...sel,
                  parentNodeId: rootNode.id,
                })
              }
              onClickBranch={handleOpenAndFocusBranch}
            />
          </div>

          <div
            className="resizer"
            onMouseDown={() => {
              draggingDividerRef.current = 0;
              document.body.style.cursor = 'col-resize';
              document.body.style.userSelect = 'none';
            }}
          />

          {/* Middle Column: Persistent Root Conversation */}
          <section
            className={`pane ${maximizedNodeId === rootNode.id ? 'pane-maximized' : ''}`}
            style={{ width: `${colWidths[1]}%`, minWidth: 260 }}
          >
            <div className="pane-header">
              <div className="pane-title">
                <MessageSquareText size={15} style={{ color: 'var(--accent)' }} />
                <span>{t.rootChatHeader}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {t.rootChatHint}
                </span>
                <button
                  type="button"
                  className={`btn btn-ghost ${maximizedNodeId === rootNode.id ? 'btn-active-pill' : ''}`}
                  style={{ height: 24, padding: '0 7px', fontSize: 11.5, gap: 4 }}
                  title={maximizedNodeId === rootNode.id ? t.restoreBtnTitle : t.maximizeBtnTitle}
                  onClick={() => handleToggleMaximize(rootNode.id)}
                >
                  {maximizedNodeId === rootNode.id ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  {maximizedNodeId === rootNode.id ? t.restoreBtn : t.maximizeBtn}
                </button>
              </div>
            </div>

            <div style={{ flex: 1, minHeight: 0 }}>
              <ChatWindow
                node={rootNode}
                allNodes={currentDoc.nodes}
                focusedNodeId={focusedNodeId}
                streamingText={streamingByNode[rootNode.id] ?? null}
                errorText={errorByNode[rootNode.id] ?? null}
                placeholder={t.rootChatPlaceholder}
                emptyActionLabel={t.rootEmptyAction}
                onEmptyAction={() =>
                  handleSendMessage(
                    rootNode.id,
                    lang === 'en' && settings.default_prompt_en
                      ? settings.default_prompt_en
                      : settings.default_prompt
                  )
                }
                onSendMessage={handleSendMessage}
                onEditMessage={handleEditMessage}
                onStopStream={handleStopStream}
                onSelectMessageText={setPendingSelection}
                onClickBranch={handleOpenAndFocusBranch}
              />
            </div>
          </section>

          <div
            className="resizer"
            onMouseDown={() => {
              draggingDividerRef.current = 1;
              document.body.style.cursor = 'col-resize';
              document.body.style.userSelect = 'none';
            }}
          />

          {/* Right Column: Question Tree + Open Expansion Windows */}
          <div style={{ width: `${colWidths[2]}%`, height: '100%', display: 'flex', flexDirection: 'column', minWidth: 280 }}>
            <ExpansionWorkspace
              rootNode={rootNode}
              allNodes={currentDoc.nodes}
              focusedNodeId={focusedNodeId}
              focusSeq={focusSeq}
              maximizedNodeId={maximizedNodeId}
              streamingByNode={streamingByNode}
              errorByNode={errorByNode}
              onToggleNodeOpen={handleToggleNodeOpen}
              onToggleMaximize={handleToggleMaximize}
              onToggleAll={handleToggleAllBranches}
              onFocusNode={focusNode}
              onDeleteNode={handleDeleteNode}
              onSendMessage={handleSendMessage}
              onEditMessage={handleEditMessage}
              onStopStream={handleStopStream}
              onSelectMessageText={setPendingSelection}
              onJumpToPdfPage={(page) => setJumpToPage((prev) => ({ page, seq: (prev?.seq || 0) + 1 }))}
            />
          </div>
        </main>
      )}

      {pendingSelection && (
        <SelectionPopover
          selection={pendingSelection}
          onSubmit={handleConfirmBranchSelection}
          onCancel={() => setPendingSelection(null)}
        />
      )}

      {showNewModal && (
        <NewDocumentModal
          defaultPrompt={
            lang === 'en' && settings.default_prompt_en && settings.default_prompt === settings.default_prompt_zh
              ? settings.default_prompt_en
              : settings.default_prompt
          }
          onClose={() => setShowNewModal(false)}
          onCreated={handleDocumentCreated}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          settings={settings}
          authStatus={authStatus}
          onClose={() => setShowSettingsModal(false)}
          onSaved={setSettings}
          onRefreshAuth={refreshAuth}
        />
      )}

      {showExportModal && currentDoc && (
        <ExportMarkdownModal
          docId={currentDoc.id}
          docTitle={currentDoc.title}
          onClose={() => setShowExportModal(false)}
        />
      )}
    </>
  );
}
