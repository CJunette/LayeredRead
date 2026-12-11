import type {
  AppSettings,
  AuthStatus,
  ChatMessage,
  DocumentFull,
  DocumentNote,
  DocumentSummary,
  GDriveExportResult,
  GDriveFolderItem,
  GDriveStatus,
  QuoteMeta,
  TreeNode,
} from './types';

export interface CitationPayload {
  source_kind: 'message' | 'pdf';
  node_id?: string | null;
  message_id?: string | null;
  quote_text: string;
  quote_meta?: QuoteMeta;
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  verifyCitationPdf: (docId:string, citation:string, expectedTitle:string, file:File) => {
    const body = new FormData(); body.append('citation',citation); body.append('expected_title',expectedTitle); body.append('file',file);
    return jsonFetch<{reference:string;candidate:{titles:{value:string;source:string}[];first_page_dois:string[]};comparison:{status:string;evidence:string}}>(`/api/documents/${docId}/citations/verify-pdf`, {method:'POST',body});
  },

  verifyCitationDocument: (docId:string, citation:string, target_document_id:string, expected_title:string) => jsonFetch<{reference:string;candidate_title:string;source_text_available:boolean;comparison:{status:string;evidence:string}}>(`/api/documents/${docId}/citations/verify-document`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({citation,target_document_id,expected_title})}),
  createSharedCitations: (docId:string, body:{target_document_ids:string[];parent_id:string;parent_message_id?:string;source_kind:'message'|'pdf';quote_text:string;quote_meta?:QuoteMeta;title:string}) => jsonFetch<{nodes:TreeNode[]}>(`/api/documents/${docId}/shared-citations`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
  createSharedCitation: (docId:string, body:{target_document_id:string;parent_id:string;parent_message_id?:string;source_kind:'message'|'pdf';quote_text:string;quote_meta?:QuoteMeta;title:string}) => jsonFetch<TreeNode>(`/api/documents/${docId}/shared-citation`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),

  resolveCitation: (docId:string, query:string) => jsonFetch<{reference:string|null}>(`/api/documents/${docId}/citations/resolve`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query})}),

  searchCitations: (query:string) => jsonFetch<{results:{title:string;authors:string[];year:number|null;doi:string;url:string}[]}>('/api/citations/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query})}),

  getAuthStatus: (refresh = false) =>
    jsonFetch<AuthStatus>(`/api/auth/status${refresh ? '?refresh=true' : ''}`),

  getProvider: (provider?: string) => jsonFetch<{provider:string; base_url:string; model:string; has_api_key:boolean}>(`/api/providers${provider ? `?provider=${encodeURIComponent(provider)}` : ''}`),
  updateProvider: (body: {provider:string; base_url:string; model:string; api_key?:string; clear_api_key?:boolean}) => jsonFetch<{provider:string; base_url:string; model:string; has_api_key:boolean}>('/api/providers', {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}),

  getSettings: () => jsonFetch<AppSettings>('/api/settings'),

  updateSettings: (body: Partial<AppSettings>) =>
    jsonFetch<AppSettings>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  listDocuments: async (): Promise<DocumentSummary[]> => {
    const res = await jsonFetch<{ documents: DocumentSummary[] }>('/api/documents');
    return res.documents;
  },

  listLibraries: () => jsonFetch<{id:string;name:string;system_unfiled:boolean}[]>('/api/libraries'),
  addDocumentToLibrary: (libraryId:string, documentId:string) => jsonFetch<unknown>(`/api/libraries/${encodeURIComponent(libraryId)}/documents/batch`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({document_ids:[documentId]})}),
  updateReadingContext: (docId:string, joint_reading:boolean, library_id?:string) =>
    jsonFetch<DocumentFull>(`/api/documents/${docId}/reading-context`, {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({joint_reading, library_id:library_id || undefined})}),

  getDocument: (docId: string) => jsonFetch<DocumentFull>(`/api/documents/${docId}`),

  uploadPdf: async (file: File): Promise<DocumentFull> => {
    const form = new FormData();
    form.append('file', file);
    return jsonFetch<DocumentFull>('/api/documents/upload', {
      method: 'POST',
      body: form,
    });
  },

  ingestUrl: (url: string) =>
    jsonFetch<DocumentFull>('/api/documents/url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),

  ingestText: (content: string, title?: string) =>
    jsonFetch<DocumentFull>('/api/documents/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, title: title || '' }),
    }),

  importMarkdown: async (payload: {
    readingMd: File;
    notesMd?: File | null;
    pdfFile?: File | null;
    refetchSource?: boolean;
  }): Promise<DocumentFull> => {
    const form = new FormData();
    form.append('reading_md', payload.readingMd);
    if (payload.notesMd) form.append('notes_md', payload.notesMd);
    if (payload.pdfFile) form.append('pdf_file', payload.pdfFile);
    form.append('refetch_source', String(payload.refetchSource ?? true));
    return jsonFetch<DocumentFull>('/api/documents/import-markdown', {
      method: 'POST',
      body: form,
    });
  },

  importNotesMarkdown: async (docId: string, notesMd: File): Promise<DocumentFull> => {
    const form = new FormData();
    form.append('notes_md', notesMd);
    return jsonFetch<DocumentFull>(`/api/documents/${docId}/import-notes-markdown`, {
      method: 'POST',
      body: form,
    });
  },

  attachPdf: async (docId: string, file: File): Promise<DocumentFull> => {
    const form = new FormData();
    form.append('file', file);
    return jsonFetch<DocumentFull>(`/api/documents/${docId}/attach-pdf`, {
      method: 'POST',
      body: form,
    });
  },

  deleteDocument: (docId: string) =>
    jsonFetch<{ deleted: boolean }>(`/api/documents/${docId}`, { method: 'DELETE' }),

  createBranchNode: (
    docId: string,
    payload: {
      parent_id: string;
      parent_message_id?: string;
      source_kind: 'message' | 'pdf';
      quote_text: string;
      quote_meta?: QuoteMeta;
      title?: string;
    }
  ) =>
    jsonFetch<TreeNode>(`/api/documents/${docId}/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateNode: (nodeId: string, payload: { is_open?: boolean; title?: string }) =>
    jsonFetch<TreeNode>(`/api/nodes/${nodeId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteNode: (nodeId: string) =>
    jsonFetch<{ deleted: boolean }>(`/api/nodes/${nodeId}`, { method: 'DELETE' }),

  createNote: (
    docId: string,
    payload: {
      title?: string;
      content?: string;
      initial_citation?: CitationPayload;
    }
  ) =>
    jsonFetch<DocumentNote>(`/api/documents/${docId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateNote: (noteId: string, payload: { title?: string; content?: string }) =>
    jsonFetch<DocumentNote>(`/api/notes/${noteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteNote: (noteId: string) =>
    jsonFetch<{ deleted: boolean; id: string }>(`/api/notes/${noteId}`, { method: 'DELETE' }),

  addCitation: (noteId: string, payload: CitationPayload) =>
    jsonFetch<DocumentNote>(`/api/notes/${noteId}/citations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteCitation: (citationId: string) =>
    jsonFetch<DocumentNote>(`/api/citations/${citationId}`, { method: 'DELETE' }),

  pdfUrl: (docId: string) => `/api/documents/${docId}/pdf`,

  webpageUrl: (docId: string) => `/api/documents/${docId}/webpage`,

  exportMarkdownUrl: (docId: string, lang: 'en' | 'zh' = 'zh') =>
    `/api/documents/${docId}/export.md?lang=${lang}`,

  fetchExportMarkdown: async (docId: string, lang: 'en' | 'zh' = 'zh'): Promise<string> => {
    const res = await fetch(`/api/documents/${docId}/export.md?lang=${lang}`);
    if (!res.ok) {
      throw new Error(`Export failed (${res.status})`);
    }
    return res.text();
  },

  exportNotesMarkdownUrl: (docId: string, lang: 'en' | 'zh' = 'zh') =>
    `/api/documents/${docId}/notes/export.md?lang=${lang}`,

  fetchExportNotesMarkdown: async (docId: string, lang: 'en' | 'zh' = 'zh'): Promise<string> => {
    const res = await fetch(`/api/documents/${docId}/notes/export.md?lang=${lang}`);
    if (!res.ok) {
      throw new Error(`Export notes failed (${res.status})`);
    }
    return res.text();
  },

  getGDriveStatus: () => jsonFetch<GDriveStatus>('/api/gdrive/status'),

  updateGDriveConfig: (payload: {
    client_id?: string;
    client_secret?: string;
    folder_name?: string;
    client_json?: string;
  }) =>
    jsonFetch<GDriveStatus>('/api/gdrive/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  disconnectGDrive: () =>
    jsonFetch<GDriveStatus>('/api/gdrive/disconnect', { method: 'POST' }),

  startInstantGDriveLogin: () =>
    jsonFetch<{ session_id: string; auth_url: string }>('/api/gdrive/instant-login/start', {
      method: 'POST',
    }),

  getInstantGDriveLoginStatus: (sessionId: string) =>
    jsonFetch<{
      status: 'idle' | 'waiting' | 'done' | 'error';
      connected: boolean;
      account_email: string | null;
      folder_name: string;
      error: string | null;
    }>(`/api/gdrive/instant-login/status/${sessionId}`),

  gdriveLoginUrl: () => '/api/gdrive/login',

  listGDriveFolders: (path = '') =>
    jsonFetch<{ path: string; folders: GDriveFolderItem[] }>(
      `/api/gdrive/folders?path=${encodeURIComponent(path)}`
    ),

  createGDriveFolder: (parent_path: string, name: string) =>
    jsonFetch<{ name: string; path: string }>('/api/gdrive/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_path, name }),
    }),

  exportToGDrive: (
    docId: string,
    payload: { mode: 'reading' | 'notes'; lang: 'en' | 'zh'; folder_name?: string; filename?: string }
  ) =>
    jsonFetch<GDriveExportResult>(`/api/documents/${docId}/export/gdrive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
};

export interface StreamHandlers {
  onUserMessage?: (msg: ChatMessage) => void;
  onEditedMessages?: (messages: ChatMessage[], title: string) => void;
  onDelta: (text: string) => void;
  onDone: (msg: ChatMessage) => void;
  onError: (message: string) => void;
}

async function consumeSseStream(
  url: string,
  payload: Record<string, unknown>,
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    let msg = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // ignore
    }
    handlers.onError(msg);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data:')) continue;
      const rawJson = line.slice(5).trim();
      if (!rawJson) continue;
      try {
        const ev = JSON.parse(rawJson);
        if (ev.type === 'user_message' && ev.message) {
          handlers.onUserMessage?.(ev.message);
        } else if (ev.type === 'edited_messages' && Array.isArray(ev.messages)) {
          handlers.onEditedMessages?.(ev.messages, ev.title || '');
        } else if (ev.type === 'delta' && typeof ev.text === 'string') {
          handlers.onDelta(ev.text);
        } else if (ev.type === 'done' && ev.message) {
          handlers.onDone(ev.message);
        } else if (ev.type === 'error') {
          handlers.onError(ev.message || '未知错误');
        }
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

export function streamNodeChat(
  nodeId: string,
  prompt: string,
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  return consumeSseStream(`/api/nodes/${nodeId}/chat/stream`, { prompt }, handlers, signal);
}

export function streamEditNodeMessage(
  nodeId: string,
  messageId: string,
  prompt: string,
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  return consumeSseStream(
    `/api/nodes/${nodeId}/messages/${messageId}/edit/stream`,
    { prompt },
    handlers,
    signal
  );
}
