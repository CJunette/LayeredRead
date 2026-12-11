# 更新日志 / Changelog

## 未发布 — 阅读库与本地存储 / Unreleased — Reading libraries and local storage

### 中文

- 共享对话笔记在关联文章中共享，独有内容的笔记保持独立；升级和恢复支持共享笔记。
- 自动填入 DOI 并支持引用编号跳转；受限网页会提示更换来源。修复 PDF 文件选择显示，并扩大共享论文文本预算。

- 网页预览检测到导航异常遮挡正文时，自动显示提取正文，并允许切回原网页。

- 引用论文提交时创建新阅读条目，可逐篇选择阅读库，默认进入未归档阅读。

- 追问时自动导入填写的引用论文，并提示缺少问题或导入失败，避免提交按钮无说明地变灰。

- 移除引用标题输入和导入时的自动身份核对，简化引用论文的添加流程。

- 引用条目显示原文编号，并可逐项移除或重新添加，方便只追问选中的文献。

- 将文献搜索与每篇引用论文的链接和 PDF 输入集中展示，支持将搜索结果链接填入对应条目。

- 检查引用时自动识别选中文字中的编号，并尝试为每篇论文填入原文的参考文献条目；查找不到时保留编号供手动补充。

- 优化引用检查面板：每篇论文单独填写参考文献信息，扩大输入框并保持悬浮；支持点击 PDF 外部链接和文内跳转。

- 共享引用可递归扩展；同一段文字可分别添加多篇引用论文，为每篇生成独立追问与回答。

- 新增引用论文与共享追问：支持 PDF 或网页、单份对话双侧查看，以及删除条目后保留共享部分。

- 联合阅读改为按文章开关；导入时可选择所属库和首次自动阅读的开关状态。

- 新增本地阅读库工作空间，支持在 `data/library/` 内创建或关联目录、浏览文件、手动同步和设置统筹文档；统筹文档可由用户撰写或生成 AI 草稿。
- 每篇阅读在共享 `data/library/articles/` 下有独立结构化记录和可读 Markdown；数据库保留完整运行时副本，并可从归档重建到新的目标目录。
- 自动维护“未归档阅读”系统库：旧版无库阅读与新导入阅读进入该库；加入普通库后移出，从最后一个普通库移出后自动返回。保留已有的普通库归类。
- 支持多个库引用同一阅读、批量归类、在工作空间中拖动未归档阅读、查看所属库标签、将库内阅读加入其他库和从条目继续阅读。
- 新增可选择的联合阅读：按关键词检索同库文章、对话、笔记和统筹文档的有限片段，标注来源；原始内容不会因上下文裁剪而删除。
- 为 agent 提供创建默认库、查看未归档阅读和归类的本地接口与操作规范；增加隔离的迁移、归档恢复与归类不变量测试。
- 限制：目录同步需手动触发且只扫描第一层；生成的 Markdown 不支持外部编辑回写；SQLite 仍包含完整工作副本，PDF/网页副本可能重复占用空间。AI 请求会发送选中的上下文给配置的服务。

升级前请阅读 [升级指南](docs/UPGRADE_READING_LIBRARY.md)。完整存储约束和恢复说明见 [兼容与迁移文档](docs/LIBRARY_STORAGE_AND_MIGRATION.md)。

### English

- Notes from shared conversations appear in associated papers; private notes remain local. Upgrade and recovery support shared notes.
- Prefill DOIs and navigate citation numbers, report restricted pages, show selected PDF filenames and increase shared-paper text budgets.

- When a webpage preview has an abnormally expanded navigation header, show extracted text with an option to return to the original page.

- Submitting cited papers creates reading entries with a per-paper library choice, defaulting to Unfiled.

- Automatically import supplied cited papers when submitting a follow-up, with clear feedback for missing questions or import failures.

- Removed the cited-title field and automatic identity verification during import to simplify adding cited papers.

- Citation entries show their source numbers and can be removed or added individually to follow up only on selected papers.

- Grouped literature search with each cited paper’s URL and PDF inputs, and added an action to use a search-result link in that entry.

- Citation checking detects numbered references in the selected text and attempts to fill each source bibliography entry, retaining unresolved numbers for manual completion.

- Improved citation checking with per-paper reference details, a larger input and a persistent floating panel; PDF external and internal links are clickable.

- Shared citation discussions can be extended recursively; multiple cited papers create separate discussions and answers.

- Added cited papers and shared discussions using a supplied PDF or webpage, one conversation visible from both papers, and preservation of the shared portion after paper deletion.

- Joint reading is now controlled per paper; import can select a library and configure the first automatic reading.

- Added a local reading-library workspace to create or link folders inside `data/library/`, browse files, manually synchronize them, and write or generate a library overview.
- Each reading has a structured record and readable Markdown in the shared `data/library/articles/` area. SQLite retains a complete working copy; archives can rebuild an index into a new destination.
- Added a system-managed Unfiled library: legacy readings without a library and newly imported readings enter it; assigning a normal library removes that membership, and removing the last normal membership restores it. Existing normal-library assignments are preserved.
- Added multiple-library membership, bulk organization, dragging unfiled readings, membership labels, adding an existing reading to another library, and a continue-reading action.
- Added optional joint reading with bounded, source-labelled keyword retrieval across articles, conversations, notes and the overview. Context trimming does not delete stored material.
- Added local agent endpoints and guidance for creating a default library, inspecting unfiled readings and organizing documents, plus isolated tests for migration, recovery and membership invariants.
- Limitations: folder sync is manual and top-level only; edits to generated Markdown are not imported; SQLite retains a full working copy and PDF/webpage copies may use extra space. AI requests send selected context to the configured service.

Read the [upgrade guide](docs/UPGRADE_READING_LIBRARY.md) before upgrading and the [storage and migration guide](docs/LIBRARY_STORAGE_AND_MIGRATION.md) for compatibility and recovery details.
