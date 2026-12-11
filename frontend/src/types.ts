export interface PdfRect {
  x: number; // 0..1 normalized
  y: number;
  w: number;
  h: number;
}

export interface QuoteMeta {
  page?: number;
  rects?: PdfRect[];
  message_id?: string;
  start_offset?: number;
  end_offset?: number;
}

export interface ChatMessage {
  id: string;
  node_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export interface TreeNode {
  shared_target_id?: string;
  shared_target_title?: string;
  id: string;
  document_id: string;
  parent_id: string | null;
  parent_message_id: string | null;
  source_kind: 'root' | 'message' | 'pdf';
  quote_text: string | null;
  quote_meta: QuoteMeta | null;
  title: string;
  depth: number;
  is_open: boolean;
  created_at: string;
  messages: ChatMessage[];
}

export interface DocumentSummary {
  id: string;
  title: string;
  source_type: 'pdf' | 'url';
  source_url: string | null;
  pdf_filename: string | null;
  page_count: number;
  branch_count: number;
  created_at: string;
  updated_at: string;
}

export interface NoteCitation {
  id: string;
  note_id: string;
  source_kind: 'message' | 'pdf';
  node_id: string | null;
  message_id: string | null;
  quote_text: string;
  quote_meta: QuoteMeta | null;
  created_at: string;
}

export interface DocumentNote {
  id: string;
  document_id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
  citations: NoteCitation[];
}

export interface DocumentFull {
  joint_reading: boolean;
  id: string;
  title: string;
  source_type: 'pdf' | 'url';
  source_url: string | null;
  pdf_filename: string | null;
  html_content: string | null;
  page_count: number;
  text_length: number;
  created_at: string;
  updated_at: string;
  nodes: TreeNode[];
  notes: DocumentNote[];
}

export interface ModelOption {
  slug: string;
  label: string;
}

export interface AuthStatus {
  cli_installed: boolean;
  authenticated: boolean;
  auth_method: 'antigravity_account' | 'google_oauth' | 'api_key' | 'none';
  account: string | null;
  available_models?: ModelOption[];
  error?: string | null;
  login_command: string;
}

export interface AppSettings {
  default_prompt: string;
  gemini_model: string;
  default_prompt_zh?: string;
  default_prompt_en?: string;
}

export interface GDriveStatus {
  configured: boolean;
  connected: boolean;
  auth_mode?: 'rclone' | 'custom_oauth';
  instant_login_ready?: boolean;
  account_email: string | null;
  folder_name: string;
  client_id_hint: string;
  redirect_uri: string;
}

export interface GDriveFolderItem {
  id: string;
  name: string;
  path: string;
}

export interface GDriveExportResult {
  file_id: string;
  name: string;
  web_view_link: string;
  folder_name: string;
  account_email: string | null;
  updated: boolean;
}

export interface PendingBranchSelection {
  parentNodeId: string;
  parentMessageId?: string;
  sourceKind: 'message' | 'pdf';
  quoteText: string;
  quoteMeta?: QuoteMeta;
  anchorX: number;
  anchorY: number;
}
