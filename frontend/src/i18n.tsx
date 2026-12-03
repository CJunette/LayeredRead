import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Lang = 'en' | 'zh';

const STORAGE_KEY = 'layeredread_lang_v1';

function detectInitialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    // ignore
  }
  if (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')) {
    return 'zh';
  }
  return 'en';
}

export const translations = {
  en: {
    pageTitle: 'LayeredRead · Multi-Layer Paper Reading Workbench',
    // TopBar
    noDocsOption: 'No papers yet — import one to begin',
    branchesCount: (n: number) => `${n} ${n === 1 ? 'branch' : 'branches'}`,
    deleteDocTitle: 'Delete current paper and all notes',
    importBtn: 'Import Paper / URL',
    modelSelectTitle: 'Quick-switch active model',
    authTitle: 'View or configure account authorization',
    authOk: 'Connected',
    authWarn: 'Not Signed In',
    promptsBtn: 'Prompts',
    promptsBtnTitle: 'Default reading prompt & model settings',
    notesBtn: 'Notes',
    notesBtnTitle: 'Open floating annotated notes for this paper',
    exportNotesBtn: 'Export Notes',
    exportNotesBtnTitle: 'Preview, copy, or download annotated notes separately (.md)',
    exportBtn: 'Export Markdown',
    exportBtnTitle: 'Preview, copy, or download layered notes as Markdown (.md)',
    langSwitchTitle: 'Switch UI language (English / 中文)',

    // Welcome & App
    welcomeTitle: 'Start Your Multi-Layer Paper Reading',
    welcomeDesc:
      'Import a paper PDF, arXiv link, or webpage powered by your local Google / Gemini Pro (Antigravity) account. Highlight anything you want to unpack to spawn recursive right-expanding branches, then export the full reasoning tree to Markdown.',
    importFirstBtn: 'Import Your First Paper / URL',
    setupAuthBtn: 'Configure Account Sign-in',
    rootChatHeader: 'Root Conversation (Pinned)',
    rootChatHint: 'Select AI text to open a branch',
    rootChatPlaceholder: 'Ask a follow-up in root chat... (⌘+Enter / Ctrl+Enter to send, Enter for newline)',
    rootEmptyAction: 'Start Initial Reading with Default Prompt',
    confirmDeleteDoc: 'Delete this paper and all of its layered Q&A branches?',
    confirmDeleteNodeWithChildren:
      'Deleting this branch will also remove all nested child layers beneath it. Continue?',
    confirmDeleteNode: 'Delete this expansion branch?',
    streamInterrupted: 'Stream interrupted',

    // DocumentPane
    pagesCount: (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`,
    annotationsCount: (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`,
    zoomOut: 'Zoom out',
    zoomIn: 'Zoom in',
    originalWebpage: 'Original Page',
    extractedText: 'Extracted Text',
    openInNewTab: 'Open original URL in new tab',
    importedTextBadge: 'Imported Text',
    renderingPdf: 'Rendering PDF...',
    pdfLoadFailed: (msg: string) => `Failed to load PDF: ${msg}`,
    pdfHighlightTip: (depth: number, title: string) => `PDF note → jump to L${depth}: ${title}`,
    noBodyContent: '(No body content)',
    pdfMissingTitle: 'Restored from LayeredRead Markdown',
    pdfMissingDesc:
      'Original local PDF file is not attached yet. Attach the original PDF below to restore native PDF rendering, highlight boxes, and full-text AI follow-ups.',
    attachPdfBtn: 'Attach Original PDF',
    attachingPdfBtn: 'Attaching PDF...',

    // ChatWindow
    emptyRootMsg: 'Initial paper reading has not been generated yet',
    emptyBranchMsg: 'Ask a question below to dive into the highlighted excerpt',
    roleReadingPrompt: 'Reading Prompt',
    roleYourQuestion: 'Your Question',
    roleAssistantHint: 'Gemini Reply · Select text to branch',
    editBtn: 'Edit',
    editBtnTitle: 'Edit this message and regenerate reply',
    editHint: '⌘/Ctrl+Enter to save & regenerate · Replaces replies below',
    cancelBtn: 'Cancel',
    saveRegenBtn: 'Save & Regenerate',
    streamingHeader: 'Gemini is generating...',
    streamingWaiting: 'Calling local Antigravity account...',
    backToBottomStreaming: 'Generating · Back to bottom',
    backToBottom: 'Back to bottom',
    backToBottomTitle: 'Jump to latest output',
    stopStreamTitle: 'Stop generation',
    sendTitle: 'Send (⌘+Enter / Ctrl+Enter)',
    chipTooltip: (depth: number, title: string) => `Open / focus L${depth} branch: ${title}`,
    markTooltip: (depth: number, title: string) => `Click to locate L${depth} branch: ${title}`,

    // SelectionPopover
    pillBtn: 'Follow-up Branch',
    pillTitle: 'Open a next-layer follow-up branch for the selected text',
    pillNoteBtn: 'Add to Note',
    pillNoteTitle: 'Save selected text as a citation in a new or existing note',
    popPdfHeader: (page: number | string) => `Annotate PDF p.${page} & open branch`,
    popMsgHeader: 'Open next-layer branch for selection',
    popPlaceholder: 'Ask what you want unpacked or clarified... (⌘+Enter / Ctrl+Enter to send)',
    popHint: 'Click outside to close · ⌘/Ctrl+Enter Send',
    popSubmit: 'Open Branch',
    notePickHeader: 'Save Selection to Note',
    noteNewPlaceholder: 'New note title (leave blank to auto-name)',
    noteNewCreateBtn: 'Create Note',
    noteExistingLabel: 'Or add as citation to an existing note:',
    noteCitationCount: (n: number) => `${n} ${n === 1 ? 'citation' : 'citations'}`,

    // NoteFloatingWindow
    noteWinEmptyTitle: 'No notes for this paper yet',
    noteWinEmptyDesc:
      'Highlight text in the PDF or any conversation and click "Add to Note", or create a blank note below.',
    noteWinCreateBlank: 'New Blank Note',
    noteWinNewTip: 'Create a new note for this paper',
    noteWinDeleteTip: 'Delete this note',
    noteWinCloseTip: 'Close floating note window',
    noteWinConfirmDelete: 'Delete this note and its citations?',
    noteWinTitlePlaceholder: 'Note title...',
    noteWinCitationsHeader: (n: number) => `Citations (${n})`,
    noteWinNoCitations: 'No citations yet — select any text and choose "Add to Note" to add one.',
    noteWinJumpTip: 'Click to jump to source location',
    noteWinRemoveCitTip: 'Remove this citation',
    noteWinBodyPlaceholder: 'Write your thoughts, summaries, or annotations here...',
    noteWinSaved: 'Saved',
    noteWinSaving: 'Saving...',
    noteWinSrcPdf: (page: number | string) => `PDF p.${page}`,
    noteWinSrcRoot: 'Root Chat',
    noteWinSrcBranch: (depth: number, title: string) => `L${depth} · ${title}`,
    noteHighlightTip: (title: string) => `Note citation → open note: ${title}`,
    noteUntitled: 'Untitled Note',

    // QuestionTree
    treeTitle: 'Question Tree',
    treeCount: (open: number, total: number) => `${open}/${total} open`,
    openAll: 'Open All',
    closeAll: 'Hide All',
    treeEmpty:
      'No branches yet. Select text in the PDF or middle Root Conversation to open layered follow-up windows.',
    srcRoot: 'Root',
    nodeOpen: 'Open',
    nodeHidden: 'Hidden',
    toggleHideTip: 'Hide this window',
    toggleShowTip: 'Show this window',
    deleteWithChildrenTip: 'Delete this node and all child layers',
    deleteNodeTip: 'Delete this branch node',

    // ExpansionWorkspace
    boardEmptyTitle: 'Horizontal Multi-Layer Branches (L1 → L2 → L3 → ...)',
    boardEmptyDesc:
      'Select text in the Root Conversation or PDF to spawn an L1 window on the right; select inside any branch to expand L2, L3... infinitely rightward with connector lines.',
    layerHeader: (depth: number) => `Layer ${depth}`,
    layerWinCount: (n: number) => `${n} ${n === 1 ? 'window' : 'windows'}`,
    breadcrumbRoot: 'Root',
    headerExpandTip: 'Click to expand this window',
    headerCollapseTip: 'Click to collapse (keeps title bar only)',
    maximizeBtn: 'Expand',
    restoreBtn: 'Restore',
    maximizeBtnTitle: 'Expand this conversation to full page',
    restoreBtnTitle: 'Restore to original position (Esc)',
    hideBtn: 'Hide',
    hideBtnTitle: 'Hide from board (kept in Question Tree; delete via Question Tree)',
    quotedFromPdf: (page: number | string) => `Quoted from PDF p.${page}`,
    quotedFromRoot: 'Quoted from Root Conversation',
    quotedFromLayer: (depth: number) => `Quoted from L${depth} Reply`,
    locatePdfBtn: 'Locate in PDF',
    branchPlaceholder: 'Continue follow-up... (⌘/Ctrl+Enter to send; select reply text to expand L+1)',
    resizeHandleTip: 'Drag to resize this layer (double-click to reset)',

    // NewDocumentModal
    importModalTitle: 'Import Paper PDF, Webpage URL, or Text',
    tabFile: '📄 Upload PDF / HTML',
    tabUrl: '🌐 Web / Paper URL',
    tabText: '📋 Paste Text',
    tabRestore: '♻️ Restore MD',
    restoreMdLabel: 'Layered Reading Markdown (.md) — required for full workspace restore',
    restoreMdPlaceholder: 'Drop or click to select an exported layered-notes .md file',
    restoreNotesLabel: 'Annotated Notes Markdown (.md) — optional, restores notes & citations together',
    restoreNotesPlaceholder: 'Optional: select exported annotated-notes .md',
    restorePdfLabel: 'Original PDF (.pdf) — optional for local PDF papers (can also attach later)',
    restorePdfPlaceholder: 'Optional: attach original .pdf file',
    restoreRefetchCheck: 'Automatically re-fetch original webpage / arXiv PDF if URL is present',
    restoreSubmitBtn: 'Restore Workspace',
    restoreOnlyNotesDivider: 'Or import an Annotated Notes .md directly into the currently open paper:',
    restoreOnlyNotesBtn: 'Import Notes into Current Paper',
    errNoRestoreMd: 'Please select an exported LayeredRead Markdown (.md) file first',
    dropzoneTitle: 'Drop a file here, or click to browse',
    dropzoneSub: 'Supports .pdf (native render + highlight) and .html / .htm / .md / .txt',
    changeFileHint: 'Click to change file',
    urlLabel: 'Webpage or Paper URL',
    urlPlaceholder: 'e.g. https://arxiv.org/abs/1706.03762 or any HTML paper / blog link',
    urlHint:
      'Supports public HTML webpages, JS-rendered pages, arXiv links (abs auto-fetches PDF), and local file:// paths.',
    pasteTitleLabel: 'Title (optional, auto-detected if empty)',
    pasteTitlePlaceholder: 'e.g. Paper or article title',
    pasteBodyLabel: 'Paste article text, Markdown, or HTML',
    pasteBodyPlaceholder: 'Handy for login-walled or anti-bot pages — just copy & paste here...',
    initialPromptLabel: 'Initial Reading Prompt (defaults to global setting)',
    autoReadCheck: 'Immediately run initial reading with Gemini after import',
    importingBtn: 'Importing...',
    importSubmitBtn: 'Import & Start Reading',
    errNoFile: 'Please select a PDF / HTML / Markdown file first',
    errNoUrl: 'Please enter a webpage or paper URL',
    errNoText: 'Please paste article text or HTML content',

    // SettingsModal
    settingsTitle: 'Reading Prompts & Account Settings',
    authConnectedTitle: '✅ Antigravity / Gemini Pro Account Connected',
    authDisconnectedTitle: '⚠️ Antigravity / Google Account Not Signed In',
    recheckBtn: 'Recheck',
    authConnectedDesc: (count: number) =>
      `Engine: Official Antigravity CLI (agy) · Shares your local system keychain Google sign-in (no API key required). ${count} models available.`,
    authDisconnectedDesc:
      'Run the command below in your terminal to sign in with Google via Antigravity CLI, then click Recheck:',
    copiedShort: 'Copied',
    copyShort: 'Copy',
    modelLabel: 'Active Model',
    modelAuto: 'Account Default (Auto)',
    modelInputPlaceholder: 'Leave empty for default (e.g. gemini-4-carbon-low)',
    globalPromptLabel: 'Global Default Reading Prompt',
    useEnDefaultPrompt: 'Use English Default',
    useZhDefaultPrompt: 'Use Chinese Default',
    savingBtn: 'Saving...',
    saveSettingsBtn: 'Save Settings',

    // ExportMarkdownModal & Google Drive
    exportModalTitle: 'Export Layered Reading Notes (Markdown)',
    exportNotesModalTitle: 'Export Annotated Notes (Markdown)',
    exportStats: (chars: number, lines: number) => `${chars} chars / ${lines} lines`,
    tabSource: 'Markdown Source',
    tabPreview: 'Rendered Preview',
    downloadMdBtn: 'Download .md',
    copyMdBtn: 'Copy Full MD',
    copiedMdBtn: 'Copied Full Markdown',
    exportLoading: 'Generating layered Markdown notes...',
    gdriveSaveBtn: 'Save to Google Drive',
    gdriveSavingBtn: 'Saving to Drive...',
    gdriveLoggingInBtn: 'Waiting for Google Sign-in...',
    gdriveConnectedLabel: (email: string, folder: string) =>
      folder ? `Google Drive: ${email} · Last folder: ${folder}/` : `Google Drive: ${email} · My Drive`,
    gdriveSwitchAccount: 'Switch Account',
    gdriveDisconnect: 'Sign Out',
    gdriveConfigBtn: 'Drive Settings',
    gdriveOpenLink: 'Open in Google Drive',
    gdriveSavedMsg: (folder: string, name: string, updated: boolean) => {
      const loc = folder ? `${folder}/${name}` : name;
      return updated ? `Updated ${loc} in Google Drive` : `Saved to Google Drive: ${loc}`;
    },
    gdrivePickerTitle: 'Save to Google Drive',
    gdrivePickerFilenameLabel: 'File Name (.md)',
    gdrivePickerLocationLabel: 'Choose Google Drive Folder',
    gdriveMyDriveRoot: 'My Drive',
    gdriveNewFolderBtn: 'New Folder',
    gdriveNewFolderPlaceholder: 'New folder name...',
    gdriveCreateBtn: 'Create',
    gdriveLoadingFolders: 'Loading Google Drive folders...',
    gdriveEmptyFolders: 'No subfolders here — you can save directly in this folder or create a new one.',
    gdriveConfirmSaveBtn: 'Save Here',
    gdriveSetupTitle: 'Connect Google Drive (Web OAuth Sign-in)',
    gdriveSetupDesc:
      'One-time local setup: create a free OAuth 2.0 Web Client in Google Cloud Console (enable Google Drive API, add the Redirect URI below), then upload the JSON or paste Client ID & Secret. Credentials are stored locally only and never committed to Git.',
    gdriveRedirectLabel: 'Authorized Redirect URI (copy into Google Cloud Console):',
    gdriveUploadJsonBtn: 'Import client_secret.json',
    gdriveClientIdPlaceholder: 'Google OAuth Client ID',
    gdriveClientSecretPlaceholder: 'Google OAuth Client Secret',
    gdriveFolderLabel: 'Target Drive Folder',
    gdriveSaveAndLoginBtn: 'Save & Sign in with Google',
    gdriveSaveConfigOnlyBtn: 'Save Config',
    gdriveLoginNowBtn: 'Sign in with Google',
    gdrivePopupBlocked: 'Popup was blocked by the browser. Please allow popups for this site and retry.',
    gdriveSettingsCardTitle: 'Google Drive Cloud Export',
    gdriveNotConnectedHint: 'Not signed in — sign in via browser popup when saving to Google Drive.',
  },

  zh: {
    pageTitle: 'LayeredRead · 多层级论文精读系统',
    // TopBar
    noDocsOption: '暂无论文 — 请先导入',
    branchesCount: (n: number) => `${n} 分支`,
    deleteDocTitle: '删除当前论文记录',
    importBtn: '导入论文 / 网址',
    modelSelectTitle: '快速切换当前使用的模型',
    authTitle: '查看或配置账号授权状态',
    authOk: '已授权',
    authWarn: '未登录授权',
    promptsBtn: '提示词',
    promptsBtnTitle: '默认阅读提示词与模型设置',
    notesBtn: '笔记',
    notesBtnTitle: '打开当前论文的标注笔记浮窗',
    exportNotesBtn: '导出笔记',
    exportNotesBtnTitle: '单独预览、复制或下载当前论文的标注笔记 (.md)',
    exportBtn: '导出 Markdown',
    exportBtnTitle: '预览、一键复制或下载当前论文的分层阅读笔记 (.md)',
    langSwitchTitle: '切换界面语言 (English / 中文)',

    // Welcome & App
    welcomeTitle: '开始你的多层级论文精读',
    welcomeDesc:
      '导入论文 PDF 或 arXiv / 网页链接，使用本机登录的 Gemini Pro（Antigravity）账号自动解读；读到没理解的地方随时划词向右逐层展开追问窗口，并一键导出结构化 Markdown 笔记。',
    importFirstBtn: '导入第一篇论文 / 网址',
    setupAuthBtn: '配置账号登录',
    rootChatHeader: '原始主对话（常驻）',
    rootChatHint: '划选 AI 回复可开扩展窗口',
    rootChatPlaceholder: '在主线中继续提问... (⌘+Enter / Ctrl+Enter 发送，Enter 换行)',
    rootEmptyAction: '用默认提示词开始首轮精读',
    confirmDeleteDoc: '确定删除这篇论文及其所有分层问答记录吗？',
    confirmDeleteNodeWithChildren: '删除该节点将同时删除其下方的所有子层级扩展窗口，确定删除？',
    confirmDeleteNode: '确定删除这个扩展追问节点吗？',
    streamInterrupted: '流式请求中断',

    // DocumentPane
    pagesCount: (n: number) => `${n} 页`,
    annotationsCount: (n: number) => `${n} 标注`,
    zoomOut: '缩小',
    zoomIn: '放大',
    originalWebpage: '原网页',
    extractedText: '提取正文',
    openInNewTab: '在新标签页打开原网页',
    importedTextBadge: '导入正文',
    renderingPdf: '正在渲染原版 PDF...',
    pdfLoadFailed: (msg: string) => `加载 PDF 失败：${msg}`,
    pdfHighlightTip: (depth: number, title: string) => `PDF 标注 → 点击查看 L${depth}：${title}`,
    noBodyContent: '(暂无正文内容)',
    pdfMissingTitle: '已从 LayeredRead Markdown 还原阅读记录',
    pdfMissingDesc:
      '尚未关联本地原版 PDF 文件。点击下方关联原 PDF，即可立即恢复原版 PDF 渲染、所有荧光笔高亮框以及基于全文的继续追问。',
    attachPdfBtn: '关联原 PDF 文件',
    attachingPdfBtn: '正在解析并关联 PDF...',

    // ChatWindow
    emptyRootMsg: '尚未生成首轮论文精读',
    emptyBranchMsg: '在下方输入问题，开始针对标注片段的深入追问',
    roleReadingPrompt: '阅读提示词',
    roleYourQuestion: '你的提问',
    roleAssistantHint: 'Gemini 回复 · 划选文字可开扩展窗口',
    editBtn: '编辑',
    editBtnTitle: '编辑此条内容并重新生成回复',
    editHint: '⌘/Ctrl+Enter 保存并重生成 · 将替换此条之后的回复',
    cancelBtn: '取消',
    saveRegenBtn: '保存并重新生成',
    streamingHeader: 'Gemini 正在思考与生成...',
    streamingWaiting: '正在调用本地 Antigravity 账号生成回复...',
    backToBottomStreaming: '正在生成 · 回到底部',
    backToBottom: '回到底部',
    backToBottomTitle: '跳回底部最新内容',
    stopStreamTitle: '停止生成',
    sendTitle: '发送 (⌘+Enter / Ctrl+Enter)',
    chipTooltip: (depth: number, title: string) => `点击打开/聚焦 L${depth} 扩展窗口：${title}`,
    markTooltip: (depth: number, title: string) => `点击定位 L${depth} 扩展窗口：${title}`,

    // SelectionPopover
    pillBtn: '展开追问',
    pillTitle: '针对所选文字展开下一层级追问',
    pillNoteBtn: '标注笔记',
    pillNoteTitle: '将选中内容作为引用添加到新建或已有笔记',
    popPdfHeader: (page: number | string) => `标注 PDF 第 ${page} 页并开启扩展窗口`,
    popMsgHeader: '针对选中内容开启下一层扩展窗口',
    popPlaceholder: '输入你想进一步追问或没读懂的问题... (⌘+Enter / Ctrl+Enter 发送)',
    popHint: '点击空白处关闭 · ⌘/Ctrl+Enter 发送',
    popSubmit: '开启扩展追问',
    notePickHeader: '添加到标注笔记',
    noteNewPlaceholder: '输入新笔记标题（留空按摘录自动命名）',
    noteNewCreateBtn: '新建笔记',
    noteExistingLabel: '或追加引用到当前论文的已有笔记：',
    noteCitationCount: (n: number) => `${n} 条引用`,

    // NoteFloatingWindow
    noteWinEmptyTitle: '当前论文还没有标注笔记',
    noteWinEmptyDesc:
      '在左侧 PDF 或任意对话回复中划选文字，点击「标注笔记」即可将摘录作为可跳转引用存入笔记，也可以直接新建空白笔记。',
    noteWinCreateBlank: '新建空白笔记',
    noteWinNewTip: '为当前论文新建一条笔记',
    noteWinDeleteTip: '删除当前笔记',
    noteWinCloseTip: '关闭笔记浮窗',
    noteWinConfirmDelete: '确定删除这条笔记及其包含的所有引用吗？',
    noteWinTitlePlaceholder: '输入笔记标题...',
    noteWinCitationsHeader: (n: number) => `引用原文 (${n})`,
    noteWinNoCitations: '暂无引用 — 划选任意文字后点击「标注笔记」即可追加引用。',
    noteWinJumpTip: '点击跳转到引用出处',
    noteWinRemoveCitTip: '移除此条引用',
    noteWinBodyPlaceholder: '在此记录你的阅读思考、总结或批注...',
    noteWinSaved: '已自动保存',
    noteWinSaving: '保存中...',
    noteWinSrcPdf: (page: number | string) => `PDF 第 ${page} 页`,
    noteWinSrcRoot: '原始主对话',
    noteWinSrcBranch: (depth: number, title: string) => `L${depth} · ${title}`,
    noteHighlightTip: (title: string) => `笔记引用 → 点击打开笔记：${title}`,
    noteUntitled: '未命名笔记',

    // QuestionTree
    treeTitle: '提问树',
    treeCount: (open: number, total: number) => `${open}/${total} 已打开`,
    openAll: '全开',
    closeAll: '全关',
    treeEmpty: '还没有扩展分支。在左侧 PDF 或中间主对话的 AI 回复中划选任意文字，即可开启逐层级扩展窗口。',
    srcRoot: '主对话',
    nodeOpen: '已开',
    nodeHidden: '已关',
    toggleHideTip: '关闭此扩展窗口',
    toggleShowTip: '打开此扩展窗口',
    deleteWithChildrenTip: '删除此节点及其所有子层级',
    deleteNodeTip: '删除此扩展节点',

    // ExpansionWorkspace
    boardEmptyTitle: '横向逐层扩展区（L1 → L2 → L3 → ...）',
    boardEmptyDesc:
      '划选中间主对话或左侧 PDF 中的文字即可在右侧开启 L1 扩展窗口；在扩展窗口中继续划词，新一层窗口会依次向右无限延伸展开并自动连线。',
    layerHeader: (depth: number) => `第 ${depth} 层扩展`,
    layerWinCount: (n: number) => `${n} 个窗口`,
    breadcrumbRoot: '主对话',
    headerExpandTip: '点击展开此窗口',
    headerCollapseTip: '点击折叠此窗口（仅保留标题路径）',
    maximizeBtn: '扩大',
    restoreBtn: '恢复',
    maximizeBtnTitle: '扩大到全屏查看此对话',
    restoreBtnTitle: '恢复到原来位置 (Esc)',
    hideBtn: '隐藏',
    hideBtnTitle: '隐藏此扩展窗口（保留在提问树中，随时可再打开；删除请在提问树操作）',
    quotedFromPdf: (page: number | string) => `标注自 PDF 第 ${page} 页`,
    quotedFromRoot: '标注自原始主对话',
    quotedFromLayer: (depth: number) => `标注自 L${depth} 扩展回复`,
    locatePdfBtn: '定位原文',
    branchPlaceholder: '继续追问... (⌘/Ctrl+Enter 发送；划选上方回复将在更右侧展开 L+1)',
    resizeHandleTip: '左右拖动调整该层宽度（双击恢复默认宽度）',

    // NewDocumentModal
    importModalTitle: '导入论文 PDF、网页链接或正文',
    tabFile: '📄 上传 PDF / HTML',
    tabUrl: '🌐 网页 / 论文链接',
    tabText: '📋 粘贴正文',
    tabRestore: '♻️ 还原 MD',
    restoreMdLabel: '分层阅读笔记 (.md)（还原完整主对话与多层追问树）',
    restoreMdPlaceholder: '拖拽或点击选择导出的分层阅读笔记 .md 文件',
    restoreNotesLabel: '配套标注笔记 (.md)（可选，同步还原所有笔记与引用定位）',
    restoreNotesPlaceholder: '可选：选择对应的标注笔记 .md 文件',
    restorePdfLabel: '原版 PDF 文件 (.pdf)（可选，本地 PDF 论文也可还原后再关联）',
    restorePdfPlaceholder: '可选：同时关联原版 .pdf 文件',
    restoreRefetchCheck: '若记录包含网页 / arXiv 链接，自动重新拉取原文',
    restoreSubmitBtn: '还原到 LayeredRead',
    restoreOnlyNotesDivider: '或仅导入一份「标注笔记 .md」到当前正在阅读的论文：',
    restoreOnlyNotesBtn: '导入笔记到当前论文',
    errNoRestoreMd: '请先选择由 LayeredRead 导出的分层阅读笔记 .md 文件',
    dropzoneTitle: '拖拽文件到这里，或点击选择文件',
    dropzoneSub: '支持 .pdf（原版渲染+划词标注）以及 .html / .htm / .md / .txt',
    changeFileHint: '点击更换文件',
    urlLabel: '网页或论文网址',
    urlPlaceholder: '例如 https://arxiv.org/abs/1706.03762 或任意 HTML 网页/博客链接',
    urlHint:
      '支持任意公开 HTML 网页、动态 JS 网页、arXiv 链接（abs 自动优先拉取 PDF）及本地 file:// 路径。',
    pasteTitleLabel: '标题（可选，留空自动提取）',
    pasteTitlePlaceholder: '例如 论文标题或文章名',
    pasteBodyLabel: '粘贴网页正文、Markdown 或 HTML 源码',
    pasteBodyPlaceholder: '适用于需要登录或有防爬虫限制的网页，直接全选复制粘贴即可...',
    initialPromptLabel: '本次初始阅读提示词（默认沿用全局设置）',
    autoReadCheck: '导入完成后立即用 Gemini 自动开始首轮精读',
    importingBtn: '正在解析导入...',
    importSubmitBtn: '导入并开始阅读',
    errNoFile: '请先选择一个 PDF / HTML / Markdown 文件',
    errNoUrl: '请输入论文或网页网址',
    errNoText: '请粘贴要阅读的文章正文或 HTML 内容',

    // SettingsModal
    settingsTitle: '默认阅读提示词与账号授权设置',
    authConnectedTitle: '✅ Antigravity / Gemini Pro 账号已授权就绪',
    authDisconnectedTitle: '⚠️ 尚未检测到 Antigravity / Google 账号登录态',
    recheckBtn: '重新检测',
    authConnectedDesc: (count: number) =>
      `授权引擎：官方 Antigravity CLI（agy）· 共享本机系统钥匙串 Google 账号登录（无需 API Key），已检测到 ${count} 个可用模型。`,
    authDisconnectedDesc: '请在终端运行下方命令启动 Antigravity CLI 并完成 Google 登录，随后点击“重新检测”：',
    copiedShort: '已复制',
    copyShort: '复制',
    modelLabel: '推理模型选择',
    modelAuto: '账号默认模型（自动选择）',
    modelInputPlaceholder: '留空则使用账号默认模型（例如 gemini-4-carbon-low）',
    globalPromptLabel: '全局默认阅读提示词',
    useEnDefaultPrompt: '填入英文默认提示词',
    useZhDefaultPrompt: '填入中文默认提示词',
    savingBtn: '保存中...',
    saveSettingsBtn: '保存设置',

    // ExportMarkdownModal & Google Drive
    exportModalTitle: '导出分层阅读笔记（Markdown）',
    exportNotesModalTitle: '导出标注笔记（Markdown）',
    exportStats: (chars: number, lines: number) => `${chars} 字符 / ${lines} 行`,
    tabSource: 'Markdown 源码',
    tabPreview: '渲染预览',
    downloadMdBtn: '下载 .md 文件',
    copyMdBtn: '一键复制完整 MD',
    copiedMdBtn: '已复制完整 Markdown',
    exportLoading: '正在整理分层阅读笔记...',
    gdriveSaveBtn: '保存到 Google Drive',
    gdriveSavingBtn: '正在上传到 Drive...',
    gdriveLoggingInBtn: '等待 Google 网页登录...',
    gdriveConnectedLabel: (email: string, folder: string) =>
      folder ? `Google Drive：${email} · 上次目录：${folder}/` : `Google Drive：${email} · 我的云端硬盘`,
    gdriveSwitchAccount: '切换账号',
    gdriveDisconnect: '退出账号',
    gdriveConfigBtn: '配置 Drive',
    gdriveOpenLink: '在 Google Drive 中打开',
    gdriveSavedMsg: (folder: string, name: string, updated: boolean) => {
      const loc = folder ? `${folder}/${name}` : name;
      return updated ? `已更新 Google Drive 中的 ${loc}` : `已保存到 Google Drive：${loc}`;
    },
    gdrivePickerTitle: '选择 Google Drive 保存位置与文件名',
    gdrivePickerFilenameLabel: '保存文件名（.md）',
    gdrivePickerLocationLabel: '选择网盘目录',
    gdriveMyDriveRoot: '我的云端硬盘',
    gdriveNewFolderBtn: '新建文件夹',
    gdriveNewFolderPlaceholder: '输入新文件夹名称...',
    gdriveCreateBtn: '创建',
    gdriveLoadingFolders: '正在读取 Google Drive 目录...',
    gdriveEmptyFolders: '当前目录下没有子文件夹，可直接保存到此处或点击右上角新建文件夹。',
    gdriveConfirmSaveBtn: '保存到此位置',
    gdriveSetupTitle: '连接 Google Drive（独立网页授权登录）',
    gdriveSetupDesc:
      '首次使用需一次性填入你自己的 Google Cloud OAuth 网页应用凭据（开启 Google Drive API，并将下方回调地址加入已授权重定向 URI）。支持直接导入下载的 client_secret.json 或粘贴 Client ID / Secret；凭据仅保存在本机 data/ 目录，绝不上传 Git。',
    gdriveRedirectLabel: '已授权的重定向 URI（复制到 Google Cloud Console）：',
    gdriveUploadJsonBtn: '导入 client_secret.json',
    gdriveClientIdPlaceholder: 'Google OAuth Client ID',
    gdriveClientSecretPlaceholder: 'Google OAuth Client Secret',
    gdriveFolderLabel: '目标网盘文件夹名',
    gdriveSaveAndLoginBtn: '保存并打开 Google 网页登录',
    gdriveSaveConfigOnlyBtn: '仅保存配置',
    gdriveLoginNowBtn: '打开 Google 网页登录',
    gdrivePopupBlocked: '浏览器拦截了登录弹窗，请允许本页面弹出窗口后重试。',
    gdriveSettingsCardTitle: 'Google Drive 云端保存',
    gdriveNotConnectedHint: '尚未登录 Google Drive — 导出时点击按钮即可在网页中单独登录对应 Google 账号。',
  },
} as const;

export type Dict = (typeof translations)['en'] | (typeof translations)['zh'];

interface I18nContextValue {
  lang: Lang;
  t: Dict;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(() => detectInitialLang());

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'en' ? 'zh' : 'en');
  }, [lang, setLang]);

  useEffect(() => {
    document.title = translations[lang].pageTitle;
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  }, [lang]);

  return (
    <I18nContext.Provider value={{ lang, t: translations[lang], setLang, toggleLang }}>
      {children}
    </I18nContext.Provider>
  );
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within LanguageProvider');
  return ctx;
}
