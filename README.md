<div align="center">

# LayeredRead

**A Multi-Layer, Branching Paper Reading Workbench**

[English](#english) · [中文说明](#中文说明)

<img src="preview.jpg" alt="LayeredRead Workspace Preview" width="100%" />

</div>

---

<a id="english"></a>

## Why LayeredRead?

> **Ever read an LLM's paper summary, have ten follow-up questions at once, lose track of the earlier ones, and end up buried in an endless chat log where you can't even find the main takeaway anymore?**

**LayeredRead** gives you a calm, structured space to ask questions one by one—and dig all the way down on any single concept without derailing your main thread:

- **Main context stays pinned**: **Original Paper (Left)** + **Root Conversation (Middle)** remain visible side by side at all times.
- **Drill all the way down (`L1 → L2 → L3...`)**: Highlight any text in the paper or AI reply, click **`↳ Follow-up Branch`**, and spawn a focused **Layer 1 (`L1`)** thread to the right. Still confused inside `L1`? Highlight inside `L1` to spawn **`L2`** further right, then **`L3`**, **`L4`**, expanding infinitely rightward with live connector lines and pruned ancestor context.
- **Export your full reasoning tree**: When you finish reading, export the entire exploration tree into a clean, cross-referenced **Markdown (`.md`)** note—with parent-side inline quote markers and a pure outline mirroring your exact `L0 → L1 → L2 → L3` thinking path.

## Key Features

### Reading library

![Reading library workspace with sample data](docs/images/reading-library.png)

Create local libraries, organize existing readings by dragging or selection, and optionally retrieve related passages from the current paper’s libraries using its per-paper joint-reading switch. Existing readings without a library appear in the system-managed Unfiled library. See the [bilingual upgrade guide](docs/UPGRADE_READING_LIBRARY.md) and [changelog](CHANGELOG.md). The screenshot uses sample data.

- **Model providers**: Use the local [Antigravity CLI (`agy`)](https://antigravity.google), an OpenAI-compatible API, or the Anthropic API. Configure the provider and model in settings.
- **Multi-Source Document Ingestion**:
  - **Local PDFs**: Native PDF.js rendering with zoom, text selection, persistent amber highlight boxes, and jump-to-page navigation.
  - **Webpages & arXiv URLs**: Renders the original webpage directly in the left pane (with a 1-click **Original Page / Extracted Text** toggle); `arxiv.org/abs/...` automatically fetches the native PDF; client-side JS/SPA pages automatically fall back to local headless Chrome rendering so dynamic articles load with full text and images.
  - **Upload `.html` / `.md` / `.txt` or Paste Raw Text**: Zero-friction fallback for login-walled or anti-bot pages.
- **Horizontal Multi-Layer Workspace (`L1 → L2 → L3 → ...`)**:
  - **Two-Step Selection UX**: Selecting text displays a subtle floating **`↳ Follow-up Branch`** pill above the selection (never hijacking focus or breaking copy/re-selection).
  - **Question Tree Management**: Toggle any branch open or hidden, or delete branches cleanly from the top Question Tree panel.
  - **Resizable & Collapsible Windows**: Drag the right edge of any layer column to resize (double-click to reset); click any card header bar to collapse/expand down to its breadcrumb path (`Root › ...`); live **SVG Bézier connector lines** visualize parent–child lineage across layers.
- **Focused Context & Reading Ergonomics**:
  - **Precision Ancestor Pruning**: Every branch receives only the current thread, the parent chain strictly up to and including its fork-anchor message (excluding unrelated post-fork chatter and sibling branches), and the paper text.
  - **Inline Edit & Regenerate**: Edit any sent message in root or branch windows and stream a fresh reply.
  - **Non-Jumping Streaming Scroll**: Scrolling up or clicking the chat area during streaming immediately locks your reading position, with a floating **Back to bottom** pill.
  - **Bilingual UI & Export (`EN` / `中文`)**: One-click language toggle in the top bar, including built-in English & Chinese default critical-reading prompts and bilingual Markdown exports.
  - **`⌘+Enter` / `Ctrl+Enter`** to send (`Enter` inserts a newline).
- **Citation follow-up**: Find or supply a cited paper as a PDF or webpage, then create separate shared discussions and answers for each cited paper. Each referenced paper becomes a new reading in Unfiled by default; a different library can be selected. Notes created from shared conversation text are shared between the corresponding papers; private notes remain local. Full-text retrieval can be incomplete and PDF images are not sent to the model; search queries sent to Crossref and content sent to the model are subject to those services. Shared discussions can be extended with additional citations; individual deletion of shared branches is not yet supported.
- **Structured Markdown Preview, Copy & Export**:
  - Opens a preview modal (**Markdown Source** & **Rendered Preview** tabs) with **One-Click Copy Full MD** and **Download `.md`**.
  - Marks exact quoted spans directly inside parent replies (`「...」[↳ Branch X · LY]` or multi-line/table start–end fences), preserves clean LaTeX math, cites exact parent turn numbers, and keeps the heading outline strictly aligned to your Question Tree.

## Quick Start

### Prerequisites

- macOS or Linux with [`uv`](https://docs.astral.sh/uv/) installed
- For the Antigravity provider, install and sign in to the official [Antigravity CLI (`agy`)](https://antigravity.google):
  ```bash
  curl -fsSL https://antigravity.google/cli/install.sh | bash
  bash scripts/login_gemini.sh
  ```

For an OpenAI-compatible or Anthropic API, select the provider in settings and enter its base URL, model ID and API key. Keys are stored locally in `data/model_providers.json` (file permissions `0600`), separate from the reading database; protect this file when backing up `data/`. API requests send the selected reading context to the configured endpoint. The app does not currently support direct Codex or Claude.ai account sign-in.

### Install & Build

```bash
# 1. Install Python backend dependencies
uv sync --directory backend

# 2. If Node.js is not installed locally, install portable Node into .tools/
python3 scripts/install_node_and_gemini.py

# 3. Install & build the React frontend
bash scripts/install_frontend.sh
bash scripts/build_frontend.sh
```

### Run

```bash
bash scripts/start.sh
```

Open **http://127.0.0.1:8000** in your browser. All papers, annotations, and branching threads are persisted locally in SQLite (`data/reading.db`).

### Local reading libraries and storage

Click **Libraries** in the top bar and create or link a folder under `data/library/`. Sync imports supported files in its top level; repeat sync after changes. Original files and reading history are retained when files go missing. You can also add existing documents manually. For each paper, the reading toolbar can enable joint reading, which retrieves a bounded set of labelled, keyword-matched excerpts from other documents, conversations and notes in its libraries; it can miss relevant connections. The editable overview is saved as `.layeredread-overview.md` in the folder. AI requests still send selected content to the configured Antigravity/Gemini service.

`data/library/articles/` contains a directory for each reading, including a structured `record.json`, readable Markdown files and extracted text, plus PDF or webpage copies when available. Multiple libraries can reference the same reading. `data/reading.db` remains the complete live working database; library settings are also recorded in `data/library/catalog.json`. Generated Markdown is for viewing and is not imported back when edited externally. The first migration retains a one-time database backup at `data/library/pre-migration-reading.db`; existing files are not automatically deleted.

To rebuild the index into a new destination, stop the app and run `cd backend && uv run python rebuild_library_index.py ../data/library /absolute/path/to/new-recovery-directory`. The command refuses to overwrite an existing database and restores available source copies. The library directory and other configuration must be backed up or copied separately. Verify readings and source files before using a recovered database. See the [storage and migration guide](docs/LIBRARY_STORAGE_AND_MIGRATION.md) for details.

## Project Structure

```text
├── preview.jpg               # Workspace preview screenshot
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py           # FastAPI routes, SSE streaming, webpage proxy & static hosting
│   │   ├── config.py         # Paths, default model, EN/ZH default reading prompts
│   │   ├── database.py       # SQLite persistence (documents, tree nodes, messages, settings)
│   │   ├── ingestion.py      # PDF / arXiv / HTML ingestion + headless Chrome SPA fallback
│   │   ├── gemini_client.py  # Antigravity CLI (agy) streaming bridge & pruned context builder
│   │   └── exporter.py       # Cross-referenced bilingual hierarchical Markdown exporter
│   └── tests/test_api.py     # Backend API, context isolation & Markdown export tests
├── frontend/                 # React + TypeScript + Vite + PDF.js + KaTeX + EN/ZH i18n
└── scripts/                  # Setup, auth, frontend build & server launch scripts
```

---

<a id="中文说明"></a>

## 中文说明

> **看到 LLM 的回复想追问，但问题太多根本问不过来？问了后面的忘了前面的？上下文越拉越长，最后连最核心的内容埋在哪都找不到了？**

**LayeredRead** 为你提供一个清爽、不丢主线的“安全提问空间”——你可以逐个询问问题，针对任意一个没懂的点一路**打破砂锅问到底**，同时完全不打断主线思路。

如上方预览图所示，界面由 **左侧原始论文页（常驻）+ 中间原始主对话（常驻）+ 右侧提问树与横向逐层扩展区（`L1 → L2 → L3 → ...`）** 组成，可选择使用 **Antigravity CLI `agy`** 或配置受支持的模型 API：

### 核心特性

- **模型服务**：可在设置中选择本地 Antigravity CLI、OpenAI 兼容 API 或 Anthropic API，并配置相应模型。
- **多源论文与网页导入**：
  - 支持上传本地 **PDF**（左侧 PDF.js 原版渲染、缩放、划词持久化高亮与页码定位）以及 `.html` / `.htm` / `.md` / `.txt`；
  - 支持输入任意 **网页 / arXiv 链接**：左侧直接渲染原版图文网页（支持一键切换 **原网页 / 提取正文**）；arXiv `abs` 链接自动拉取原版 PDF；遇到前端 JS 动态渲染页面（SPA）自动调用本机 Chrome 无头模式渲染补全；
  - 支持直接**粘贴正文 / HTML**，轻松应对需登录或强反爬站点。
- **横向无限延伸的多层级追问工作台**：
  - **两段式划词交互**：划选文字松开后仅在选区最上方弹出轻量的 **「↳ 展开追问」** 按钮，不抢焦点、不影响调整选区或复制；
  - **逐层向右展开 + 逻辑连线**：在主对话划词展开在 `L1` 列，在 `L1` 回复中继续划词自动在更右侧展开 `L2`、`L3`…，相邻层级父子窗口之间绘制实时 **SVG 贝塞尔连线**；
  - **灵活管理视图**：上方 **提问树** 统一管理每个分支的显示/隐藏与删除；每个扩展列右侧边缘可自由拖拽调宽（双击复位）；点击扩展窗口顶栏即可一键折叠/展开（折叠后仅保留 `主对话 › ...` 路径条）。
- **面向深度阅读的交互打磨**：
  - **祖先上下文精准裁剪**：每次分支追问只携带当前分支历史、父层中对应分叉锚点及之前的对话以及原论文，剔除旁支与分叉后无关闲聊；
  - **原地编辑并重新生成**：主对话和所有扩展窗口中已发送的提问均可随时编辑并流式重生成；
  - **流式防跳动阅读**：生成过程中向上滚动或点击消息区立即锁定视角，右下角提供「回到底部」悬浮按钮；
  - **中英双语界面与提示词**：顶部栏一键切换 `EN / 中文`，支持 `⌘+Enter` / `Ctrl+Enter` 发送（`Enter` 换行）。
- **引用论文追问**：查找引用文献或提供 PDF、网页后，可以为每篇论文创建共享追问。每篇引用论文默认创建在未归档阅读中，也可选择其他阅读库；每篇引用会单独生成一份追问和回答，并可在相关论文中查看和继续。共享对话选中文字创建的笔记在关联文章中共享，私有笔记仍只属于当前文章。正文提取可能不完整，PDF 图片不会发送给模型；Crossref 搜索与模型请求会分别向对应服务发送查询或上下文；共享追问可以继续关联引用论文；目前不能单独删除共享树中的分支。
- **带双向引用标记的 Markdown 导出与预览**：
  - 点击「导出 Markdown」弹出预览窗（支持切换 **Markdown 源码 / 渲染预览**），提供**一键复制完整 MD** 与下载 `.md` 文件；
  - 自动在上一层被引用处插入精准内联标记或完整段落/表格起止标注框、标明父层轮次、还原干净 LaTeX 公式，并保持大纲层级 100% 对应你的提问树。

### 模型服务配置

在设置中可选择 Antigravity CLI、OpenAI 兼容 API 或 Anthropic API；API 模式需要填写服务地址、模型 ID 和 API Key。密钥保存在本机 `data/model_providers.json`，文件权限为 `0600`，不写入阅读数据库；备份 `data/` 时请保护该文件。请求会将所选阅读上下文发送到配置的服务。目前尚不支持直接登录 Codex 或 Claude.ai 账号。

### 快速启动

```bash
# 1. 使用 Antigravity 时，安装并登录官方 CLI（API 模式可跳过）
curl -fsSL https://antigravity.google/cli/install.sh | bash
bash scripts/login_gemini.sh

# 2. 安装后端依赖 & 构建前端
uv sync --directory backend
python3 scripts/install_node_and_gemini.py   # 若本机无 Node.js
bash scripts/install_frontend.sh
bash scripts/build_frontend.sh

# 3. 启动本地服务（访问 http://127.0.0.1:8000）
bash scripts/start.sh
```

### 本地阅读文件库

![使用示例数据的阅读库工作空间](docs/images/reading-library.png)

在本地创建阅读库，通过拖拽或选择整理已有阅读，也可在文章阅读页开启联合阅读以检索所属库内的关联片段。未加入普通阅读库的文章会自动进入系统管理的“未归档阅读”。升级请参阅[中英文升级指南](docs/UPGRADE_READING_LIBRARY.md)和[更新日志](CHANGELOG.md)。截图使用示例数据。

在顶部点击“阅读库”，在 `data/library/` 下创建或关联本地文件夹，再点击“同步文件夹”。同步读取该文件夹**第一层**的 PDF、Markdown、TXT 和 HTML；修改后需再次同步。应用保存阅读记录和提取的文本到本地数据库，原文件由用户自行管理。文件移走时记录会保留；同一目录内以相同内容重命名的文件会保留原有记录。也可将已有阅读手动加入库。

每篇文章可在阅读页单独开启或关闭联合阅读，也可在导入时选择阅读库并设置首次自动阅读；提问时，系统按关键词从该文章所属普通阅读库的其他文章、阅读对话和笔记检索有来源标签的片段，限制上下文大小；原始数据不会因上下文裁剪而删除。检索并非完整或语义检索，可能遗漏关联，模型回答应核对原文。统筹文档可编辑或用 AI 生成草稿，点击保存后写入目录下的 `.layeredread-overview.md`。AI 草稿和阅读问答依旧通过已配置的 Antigravity/Gemini 服务处理，所选内容会发送给该服务；本地部署不代表模型离线运行。

### 阅读存储与恢复

`data/library/articles/` 为每篇文章保存一个目录，包含 `record.json`（完整结构化记录）、`reading.md`、`notes.md`、`profile.md` 和提取正文；如可用，还包含 PDF 或网页副本。多个阅读库通过归类关系引用同一篇文章。`data/reading.db` 是运行时索引和工作副本；归类及设置记录在 `data/library/catalog.json`。应用内修改会更新文章文件；生成的 Markdown 用于查看，不会自动导入外部编辑。首次迁移前的数据库备份保存在 `data/library/pre-migration-reading.db`，旧资料不会自动删除。

要重建索引，可在应用停止后运行 `cd backend && uv run python rebuild_library_index.py ../data/library /绝对路径/新的恢复目录`。命令拒绝覆盖已有数据库，并在新目录生成 `reading.db` 与可用的原文副本。使用恢复结果前还需将原 `library` 目录和其他需要的配置一同备份或复制；恢复后请核对阅读数量和内容。

详细的目录说明、旧版数据迁移和恢复步骤见 [阅读库兼容与迁移文档](docs/LIBRARY_STORAGE_AND_MIGRATION.md)。
