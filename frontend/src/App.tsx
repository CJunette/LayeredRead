import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Maximize2, MessageSquareText, Minimize2, Plus } from 'lucide-react';
import { api, streamEditNodeMessage, streamNodeChat } from './api';
import { useI18n } from './i18n';
import type {
  AppSettings,
  AuthStatus,
  DocumentFull,
  DocumentSummary,
  NoteCitation,
  PendingBranchSelection,
  TreeNode,
} from './types';
import { ChatWindow, type JumpToMessageTarget } from './components/ChatWindow';
import { DocumentPane } from './components/DocumentPane';
import { ExpansionWorkspace } from './components/ExpansionWorkspace';
import { ExportMarkdownModal } from './components/ExportMarkdownModal';
import type { NoteCitationWithTitle } from './components/MarkdownContent';
import { NewDocumentModal } from './components/NewDocumentModal';
import { NoteFloatingWindow } from './components/NoteFloatingWindow';
import { SelectionPopover } from './components/SelectionPopover';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';
import { LibraryModal } from './components/LibraryModal';

export default function App() {
  const { lang, t } = useI18n();
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [currentDoc, setCurrentDoc] = useState<DocumentFull | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings>({ default_prompt: '', gemini_model: '' });

  const [showLibrary, setShowLibrary] = useState(false);
  const [jointBusy, setJointBusy] = useState(false);
  const creatingBranchRef = useRef(false);
  const [showNewModal, setShowNewModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [exportModalMode, setExportModalMode] = useState<'reading' | 'notes' | null>(null);
  const [pendingSelection, setPendingSelection] = useState<PendingBranchSelection | null>(null);
  const citationPopoverPinned = useRef(false);
  const selectForBranch = useCallback((selection: PendingBranchSelection) => {
    if (!citationPopoverPinned.current) setPendingSelection(selection);
  }, []);

  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [focusSeq, setFocusSeq] = useState(0);
  const [maximizedNodeId, setMaximizedNodeId] = useState<string | null>(null);
  const [jumpToPage, setJumpToPage] = useState<{ page: number; seq: number } | null>(null);
  const [jumpToReference, setJumpToReference] = useState<{ number: string; seq: number } | null>(null);
  const [jumpToMessage, setJumpToMessage] = useState<JumpToMessageTarget | null>(null);

  // Floating annotated notes state (scoped per paper)
  const [noteWindowOpen, setNoteWindowOpen] = useState(false);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activeCitationId, setActiveCitationId] = useState<string | null>(null);

  // Per-node streaming state & abort controllers
  const [streamingByNode, setStreamingByNode] = useState<Record<string, string | null>>({});
  const [errorByNode, setErrorByNode] = useState<Record<string, string | null>>({});
  const abortMapRef = useRef<Map<string, AbortController>>(new Map());

  // Resizable 3-column widths (percentages: left, middle, right)
  const [colWidths, setColWidths] = useState<[number, number, number]>([30, 30, 40]);
  const [activeDivider, setActiveDivider] = useState<0 | 1 | null>(null);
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
    if (citationPopoverPinned.current) {
      window.alert(lang === 'zh' ? '请先关闭引用检查窗口，再切换阅读。' : 'Close the citation check window before switching papers.');
      return;
    }
    const full = await api.getDocument(docId);
    setCurrentDoc(full);
    citationPopoverPinned.current = false;
    setPendingSelection(null);
    setFocusedNodeId(null);
    setJumpToReference(null);
    setMaximizedNodeId(null);
    setNoteWindowOpen(false);
    setActiveNoteId(null);
    setActiveCitationId(null);
    setJumpToMessage(null);
  }, [lang]);

  const handleToggleMaximize = useCallback((nodeId: string) => {
    setMaximizedNodeId((prev) => (prev === nodeId ? null : nodeId));
  }, []);

  // Press Esc to restore a maximized conversation window (when no modal/popover is active)
  useEffect(() => {
    if (!maximizedNodeId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showNewModal && !showSettingsModal && !exportModalMode && !pendingSelection) {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag !== 'TEXTAREA' && activeTag !== 'INPUT') {
          setMaximizedNodeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [maximizedNodeId, showNewModal, showSettingsModal, exportModalMode, pendingSelection]);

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

  // Column resizer drag listeners (iframe-safe & never gets stuck)
  useEffect(() => {
    const stopDrag = () => {
      if (draggingDividerRef.current === null) return;
      draggingDividerRef.current = null;
      setActiveDivider(null);
      document.body.classList.remove('is-dragging-ui');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    const handleMove = (e: MouseEvent) => {
      const divider = draggingDividerRef.current;
      if (divider === null || !workspaceRef.current) return;
      // If mouse button was released outside window/iframe, stop immediately
      if ((e.buttons & 1) === 0) {
        stopDrag();
        return;
      }
      const rect = workspaceRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;

      setColWidths(([left, mid, right]) => {
        if (divider === 0) {
          const newLeft = Math.min(Math.max(12, pct), 60);
          const totalRest = left + mid;
          const newMid = Math.max(16, totalRest - newLeft);
          const adjustedRight = Math.max(20, 100 - newLeft - newMid);
          return [newLeft, 100 - newLeft - adjustedRight, adjustedRight];
        } else {
          const newRight = Math.min(Math.max(20, 100 - pct), 72);
          const newMid = Math.max(16, 100 - left - newRight);
          const adjustedLeft = Math.max(12, 100 - newMid - newRight);
          return [adjustedLeft, 100 - adjustedLeft - newRight, newRight];
        }
      });
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', stopDrag);
    window.addEventListener('blur', stopDrag);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('blur', stopDrag);
      document.body.classList.remove('is-dragging-ui');
    };
  }, []);

  const startDragDivider = (divider: 0 | 1, e: React.MouseEvent) => {
    e.preventDefault();
    draggingDividerRef.current = divider;
    setActiveDivider(divider);
    document.body.classList.add('is-dragging-ui');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const rootNode: TreeNode | null = useMemo(() => {
    if (!currentDoc) return null;
    return currentDoc.nodes.find((n) => n.parent_id === null) || currentDoc.nodes[0] || null;
  }, [currentDoc]);

  const pdfBranches = useMemo(() => {
    if (!currentDoc) return [];
    return currentDoc.nodes.filter((n) => n.source_kind === 'pdf');
  }, [currentDoc]);

  const docNotes = useMemo(() => currentDoc?.notes || [], [currentDoc]);

  const pdfNoteCitations = useMemo<NoteCitationWithTitle[]>(() => {
    const list: NoteCitationWithTitle[] = [];
    for (const note of docNotes) {
      for (const cit of note.citations) {
        if (cit.source_kind === 'pdf') {
          list.push({ ...cit, noteTitle: note.title });
        }
      }
    }
    return list;
  }, [docNotes]);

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
                      n.depth > 0 && n.messages.length === 0 && !n.title.includes(' · ')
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
    async (doc: DocumentFull, initialPrompt: string, autoRead: boolean, jointReading: boolean, libraryId: string) => {
      setShowNewModal(false);
      setCurrentDoc(doc);
      setFocusedNodeId(null);
      setMaximizedNodeId(null);
      setNoteWindowOpen(false);
      setActiveNoteId(null);
      setActiveCitationId(null);
      const root = doc.nodes.find((n) => n.parent_id === null);
      try {
        const configured = await api.updateReadingContext(doc.id, jointReading, libraryId);
        setCurrentDoc(prev => prev?.id === doc.id ? configured : prev);
      } catch (err) {
        if (root) setErrorByNode(prev => ({...prev, [root.id]: err instanceof Error ? err.message : String(err)}));
        await refreshDocumentsList();
        return;
      }
      await refreshDocumentsList();
      if (autoRead) {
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

      try {
        await api.deleteNode(nodeId);
        const updated = await api.getDocument(currentDoc.id);
        setCurrentDoc(updated);
        refreshDocumentsList().catch(() => {});
      } catch (err) {
        window.alert(err instanceof Error ? err.message : String(err));
      }
    },
    [currentDoc, refreshDocumentsList]
  );

  const handleConfirmBranchSelection = useCallback(
    async (question: string, targetDocumentIds: string[] = []) => {
      if (!currentDoc || !pendingSelection || creatingBranchRef.current) return;
      creatingBranchRef.current = true;
      const sel = pendingSelection;

      const shortTitle = question.trim().slice(0, 34) + (question.trim().length > 34 ? '…' : '');
      let newNodes: TreeNode[];
      try {
        const payload = {parent_id:sel.parentNodeId, parent_message_id:sel.parentMessageId, source_kind:sel.sourceKind, quote_text:sel.quoteText, quote_meta:sel.quoteMeta, title:shortTitle};
        newNodes = targetDocumentIds.length ? (await api.createSharedCitations(currentDoc.id, {...payload, target_document_ids:targetDocumentIds})).nodes : [await api.createBranchNode(currentDoc.id, payload)];
      } catch (err) {
        creatingBranchRef.current = false;
        window.alert(err instanceof Error ? err.message : String(err));
        return;
      }
      try {
        const refreshed = await api.getDocument(currentDoc.id);
        setCurrentDoc(doc => doc?.id === currentDoc.id ? refreshed : doc);
      } catch {
        setCurrentDoc(doc => doc?.id === currentDoc.id ? {...doc, nodes:[...doc.nodes, ...newNodes]} : doc);
      }
      creatingBranchRef.current = false;
      citationPopoverPinned.current = false;
      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();
      setMaximizedNodeId(null);
      focusNode(newNodes[0].id);
      refreshDocumentsList().catch(() => {});
      for (const node of newNodes) handleSendMessage(node.id, question);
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

  // ---------- Annotated Notes & Citations Handlers ----------

  const handleCreateNoteWithSelection = useCallback(
    async (title: string) => {
      if (!currentDoc || !pendingSelection) return;
      const sel = pendingSelection;
      try {
      const created = await api.createNote(currentDoc.id, {
        title,
        content: '',
        initial_citation: {
          source_kind: sel.sourceKind,
          node_id: sel.sourceKind === 'message' ? sel.parentNodeId : null,
          message_id: sel.parentMessageId || null,
          quote_text: sel.quoteText,
          quote_meta: sel.quoteMeta,
        },
      });
      setCurrentDoc((doc) => {
        if (!doc || doc.id !== currentDoc.id) return doc;
        return { ...doc, notes: [created, ...(doc.notes || [])] };
      });
      setActiveNoteId(created.id);
      setActiveCitationId(created.citations[0]?.id ?? null);
      setNoteWindowOpen(true);
      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();
      } catch (err) { window.alert(err instanceof Error ? err.message : String(err)); }
    },
    [currentDoc, pendingSelection]
  );

  const handleAppendToNote = useCallback(
    async (noteId: string) => {
      if (!currentDoc || !pendingSelection) return;
      const sel = pendingSelection;
      try {
      const updated = await api.addCitation(noteId, {
        source_kind: sel.sourceKind,
        node_id: sel.sourceKind === 'message' ? sel.parentNodeId : null,
        message_id: sel.parentMessageId || null,
        quote_text: sel.quoteText,
        quote_meta: sel.quoteMeta,
      });
      setCurrentDoc((doc) => {
        if (!doc || doc.id !== currentDoc.id) return doc;
        return {
          ...doc,
          notes: (doc.notes || []).map((n) => (n.id === updated.id ? updated : n)),
        };
      });
      setActiveNoteId(updated.id);
      setActiveCitationId(updated.citations[updated.citations.length - 1]?.id ?? null);
      setNoteWindowOpen(true);
      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();
      } catch (err) { window.alert(err instanceof Error ? err.message : String(err)); }
    },
    [currentDoc, pendingSelection]
  );

  const handleCreateBlankNote = useCallback(async () => {
    if (!currentDoc) return;
    const created = await api.createNote(currentDoc.id, {
      title: t.noteUntitled,
      content: '',
    });
    setCurrentDoc((doc) => {
      if (!doc || doc.id !== currentDoc.id) return doc;
      return { ...doc, notes: [created, ...(doc.notes || [])] };
    });
    setActiveNoteId(created.id);
    setNoteWindowOpen(true);
  }, [currentDoc, t.noteUntitled]);

  const handleUpdateNote = useCallback(
    async (noteId: string, payload: { title?: string; content?: string }) => {
      const updated = await api.updateNote(noteId, payload);
      setCurrentDoc((doc) => {
        if (!doc) return doc;
        return {
          ...doc,
          notes: (doc.notes || []).map((n) => (n.id === updated.id ? updated : n)),
        };
      });
    },
    []
  );

  const handleDeleteNote = useCallback(async (noteId: string) => {
    await api.deleteNote(noteId);
    setCurrentDoc((doc) => {
      if (!doc) return doc;
      const nextNotes = (doc.notes || []).filter((n) => n.id !== noteId);
      setActiveNoteId((prev) => (prev === noteId ? nextNotes[0]?.id ?? null : prev));
      return { ...doc, notes: nextNotes };
    });
  }, []);

  const handleDeleteCitation = useCallback(async (citationId: string) => {
    const updated = await api.deleteCitation(citationId);
    setCurrentDoc((doc) => {
      if (!doc) return doc;
      return {
        ...doc,
        notes: (doc.notes || []).map((n) => (n.id === updated.id ? updated : n)),
      };
    });
    setActiveCitationId((prev) => (prev === citationId ? null : prev));
  }, []);

  const handleOpenNoteFromHighlight = useCallback((noteId: string, citationId: string) => {
    setActiveNoteId(noteId);
    setActiveCitationId(citationId);
    setNoteWindowOpen(true);
  }, []);

  const handleJumpToCitation = useCallback(
    (cit: NoteCitation) => {
      setActiveCitationId(cit.id);
      if (cit.source_kind === 'pdf') {
        setMaximizedNodeId(null);
        const page = cit.quote_meta?.page || 1;
        setJumpToPage((prev) => ({ page, seq: (prev?.seq || 0) + 1 }));
        return;
      }
      if (cit.source_kind === 'message' && cit.node_id && currentDoc) {
        const targetNode = currentDoc.nodes.find((n) => n.id === cit.node_id);
        if (targetNode) {
          if (targetNode.depth > 0) {
            if (!targetNode.is_open) {
              handleToggleNodeOpen(targetNode.id, true);
            }
            setMaximizedNodeId((prev) => (prev && prev !== targetNode.id ? null : prev));
            focusNode(targetNode.id);
          } else {
            setMaximizedNodeId((prev) => (prev && prev !== targetNode.id ? null : prev));
          }
          setJumpToMessage((prev) => ({
            nodeId: targetNode.id,
            messageId: cit.message_id || '',
            citationId: cit.id,
            seq: (prev?.seq || 0) + 1,
          }));
        }
      }
    },
    [currentDoc, focusNode, handleToggleNodeOpen]
  );

  const handleToggleNotesWindow = useCallback(() => {
    setNoteWindowOpen((prev) => {
      const next = !prev;
      if (next && !activeNoteId && docNotes.length > 0) {
        setActiveNoteId(docNotes[0].id);
      }
      return next;
    });
  }, [activeNoteId, docNotes]);

  const handleAttachPdf = useCallback(
    async (file: File) => {
      if (!currentDoc) return;
      const updated = await api.attachPdf(currentDoc.id, file);
      setCurrentDoc(updated);
      refreshDocumentsList().catch(() => {});
    },
    [currentDoc, refreshDocumentsList]
  );

  const handleNotesImported = useCallback((updatedDoc: DocumentFull) => {
    setCurrentDoc(updatedDoc);
    if (updatedDoc.notes.length > 0) {
      setActiveNoteId(updatedDoc.notes[0].id);
      setNoteWindowOpen(true);
    }
  }, []);

  const handleExportMarkdown = useCallback(() => {
    if (!currentDoc) return;
    setExportModalMode('reading');
  }, [currentDoc]);

  const handleExportNotes = useCallback(() => {
    if (!currentDoc) return;
    setExportModalMode('notes');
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
        jointReading={!!currentDoc?.joint_reading}
        jointBusy={jointBusy}
        onToggleJoint={async (enabled) => {
          if (!currentDoc) return;
          const id = currentDoc.id;
          setJointBusy(true);
          try { const updated = await api.updateReadingContext(id, enabled); setCurrentDoc(prev => prev?.id === id ? {...prev, joint_reading: updated.joint_reading} : prev); }
          catch (err) { window.alert(err instanceof Error ? err.message : String(err)); }
          finally { setJointBusy(false); }
        }}
        authStatus={authStatus}
        currentModel={settings.gemini_model}
        notesCount={docNotes.length}
        notesOpen={noteWindowOpen}
        onChangeModel={handleChangeModel}
        onSelectDoc={loadDocument}
        onDeleteDoc={handleDeleteDocument}
        onOpenLibrary={() => setShowLibrary(true)}
        onOpenNewDoc={() => setShowNewModal(true)}
        onOpenSettings={() => setShowSettingsModal(true)}
        onToggleNotes={handleToggleNotesWindow}
        onExportNotes={handleExportNotes}
        onExportMarkdown={handleExportMarkdown}
      />

      {showLibrary && <LibraryModal documents={documents} lang={lang} onClose={() => setShowLibrary(false)} onRefresh={refreshDocumentsList} onOpen={loadDocument} />}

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
          <div style={{ width: `${colWidths[0]}%`, height: '100%', display: 'flex', flexDirection: 'column', minWidth: 180 }}>
            <DocumentPane
              document={currentDoc}
              pdfBranches={pdfBranches}
              pdfNoteCitations={pdfNoteCitations}
              focusedNodeId={focusedNodeId}
              activeCitationId={activeCitationId}
              jumpToPage={jumpToPage}
              jumpToReference={jumpToReference}
              onSelectPdfText={(sel) =>
                selectForBranch({
                  ...sel,
                  parentNodeId: rootNode.id,
                })
              }
              onClickBranch={handleOpenAndFocusBranch}
              onClickNoteCitation={handleOpenNoteFromHighlight}
              onAttachPdf={handleAttachPdf}
            />
          </div>

          <div
            className={`resizer ${activeDivider === 0 ? 'active' : ''}`}
            onMouseDown={(e) => startDragDivider(0, e)}
          />

          {/* Middle Column: Persistent Root Conversation */}
          <section
            className={`pane ${maximizedNodeId === rootNode.id ? 'pane-maximized' : ''}`}
            style={{ width: `${colWidths[1]}%`, minWidth: 200 }}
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
                allNotes={docNotes}
                focusedNodeId={focusedNodeId}
                activeCitationId={activeCitationId}
                jumpToMessage={jumpToMessage}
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
                onSelectMessageText={selectForBranch}
                onClickBranch={handleOpenAndFocusBranch}
                onClickNoteCitation={handleOpenNoteFromHighlight}
              />
            </div>
          </section>

          <div
            className={`resizer ${activeDivider === 1 ? 'active' : ''}`}
            onMouseDown={(e) => startDragDivider(1, e)}
          />

          {/* Right Column: Question Tree + Open Expansion Windows */}
          <div style={{ width: `${colWidths[2]}%`, height: '100%', display: 'flex', flexDirection: 'column', minWidth: 280 }}>
            <ExpansionWorkspace
              rootNode={rootNode}
              allNodes={currentDoc.nodes}
              allNotes={docNotes}
              focusedNodeId={focusedNodeId}
              focusSeq={focusSeq}
              activeCitationId={activeCitationId}
              jumpToMessage={jumpToMessage}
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
              onSelectMessageText={selectForBranch}
              onClickNoteCitation={handleOpenNoteFromHighlight}
              onJumpToPdfPage={(page) => setJumpToPage((prev) => ({ page, seq: (prev?.seq || 0) + 1 }))}
              onOpenSharedDocument={async (docId, nodeId) => { await loadDocument(docId); focusNode(nodeId); }}
            />
          </div>
        </main>
      )}

      {pendingSelection && (
        <SelectionPopover
          selection={pendingSelection}
          documentId={currentDoc!.id}
          notes={docNotes}
          onSubmitBranch={handleConfirmBranchSelection}
          onCreateNote={handleCreateNoteWithSelection}
          onAppendToNote={handleAppendToNote}
          onJumpToReference={(number) => setJumpToReference(prev => ({number, seq: (prev?.seq || 0) + 1}))}
          onPinChange={(pinned) => { citationPopoverPinned.current = pinned; }}
          onCancel={() => { citationPopoverPinned.current = false; setPendingSelection(null); }}
        />
      )}

      {noteWindowOpen && currentDoc && (
        <NoteFloatingWindow
          notes={docNotes}
          activeNoteId={activeNoteId}
          allNodes={currentDoc.nodes}
          activeCitationId={activeCitationId}
          onSelectNote={setActiveNoteId}
          onCreateBlankNote={handleCreateBlankNote}
          onUpdateNote={handleUpdateNote}
          onDeleteNote={handleDeleteNote}
          onDeleteCitation={handleDeleteCitation}
          onJumpToCitation={handleJumpToCitation}
          onExportNotes={handleExportNotes}
          onClose={() => setNoteWindowOpen(false)}
        />
      )}

      {showNewModal && (
        <NewDocumentModal
          defaultPrompt={
            lang === 'en' && settings.default_prompt_en && settings.default_prompt === settings.default_prompt_zh
              ? settings.default_prompt_en
              : settings.default_prompt
          }
          currentDocId={currentDoc?.id || null}
          currentDocTitle={currentDoc?.title || null}
          onClose={() => setShowNewModal(false)}
          onCreated={handleDocumentCreated}
          onNotesImported={handleNotesImported}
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

      {exportModalMode && currentDoc && (
        <ExportMarkdownModal
          docId={currentDoc.id}
          docTitle={currentDoc.title}
          mode={exportModalMode}
          onClose={() => setExportModalMode(null)}
        />
      )}
    </>
  );
}
