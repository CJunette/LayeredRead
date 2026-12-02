# LayeredRead · 多层级论文精读系统

基于本机已登录的 **Google / Gemini Pro（Antigravity CLI `agy`）账号**驱动的树状多层级论文精读工作台，无需额外购买 API Key。

## 核心特性

- **多源文档导入**：
  - 上传本地 **PDF**（左侧 PDF.js 原版渲染，支持缩放、划词高亮标注与页码回跳）或 `.html` / `.htm` / `.md` / `.txt`；
  - 输入任意 **网页 / arXiv 链接**（arXiv `abs` 自动优先拉取原版 PDF；公开 HTML 网页在左侧直接渲染原版图文排版，并支持「原网页 / 提取正文」切换；遇到前端 JS 动态渲染页面自动调用本机 Chrome 无头模式渲染补全）；
  - 支持直接**粘贴正文 / HTML**，轻松应对需登录或强反爬页面。
- **三栏常驻 + 横向逐层延伸工作台**：
  - **左栏（常驻）**：论文 PDF 原版渲染或原网页图文展示；
  - **中栏（常驻）**：原始主对话（按可自定义的默认提示词自动生成精读报告，支持主线多轮对话）；
  - **右栏（提问树 + 横向层级泳道 `L1 → L2 → L3 → ...`）**：
    - 顶部**提问树**统一管理所有分支节点（独立开关显示/隐藏、删除）；
    - 划选文字松开后在选区上方出现轻量 **「↳ 展开追问」** 按钮，点击后创建下一层扩展窗口；
    - 扩展窗口按层级向右无限延伸排布，每层列宽可独立拖拽调节（双击恢复默认），相邻层级父子窗口之间以动态 **SVG 贝塞尔连线**展示逻辑联系；
    - 点击每个扩展窗口顶栏即可一键**折叠/展开**（折叠后仅保留 `主对话 › ...` 路径条），右上角提供「隐藏」按钮。
- **高效精读交互**：
  - **祖先链路精准裁剪**：每层扩展追问仅携带父层中对应分叉锚点及之前的对话、当前分支历史与论文原文，自动剔除旁支与分叉后的无关内容；
  - **原地编辑并重新生成**：主对话与所有扩展窗口中的已发送提问均可随时编辑并流式重生成；
  - **流式阅读防跳动**：生成过程中向上滚动或点击消息区立即锁定视角，右下角提供一键回到底部按钮；
  - **`⌘+Enter` / `Ctrl+Enter` 发送**，`Enter` 换行，顶部栏支持一键切换可用模型。
- **结构化 Markdown 导出与预览**：
  - 点击「导出 Markdown」弹出预览窗（支持源码 / 渲染视图切换），提供**一键复制完整 MD** 与下载 `.md` 文件；
  - 导出文档包含纯粹的提问树大纲、上层被引用处的精准内联/区间标记、父层轮次索引及干净的 LaTeX 公式。

## 快速开始

### 前置依赖

- macOS / Linux，已安装 [`uv`](https://docs.astral.sh/uv/)（Python 包管理器）
- 已安装官方 [Antigravity CLI (`agy`)](https://antigravity.google) 并完成 Google / Gemini Pro 账号登录：
  ```bash
  curl -fsSL https://antigravity.google/cli/install.sh | bash
  bash scripts/login_gemini.sh
  ```

### 安装与构建

```bash
# 1. 安装后端 Python 依赖
uv sync --directory backend

# 2. 若本机未安装 Node.js，可运行便携版安装脚本（或直接使用本机 npm）
python3 scripts/install_node_and_gemini.py

# 3. 安装并构建前端
bash scripts/install_frontend.sh
bash scripts/build_frontend.sh
```

### 启动服务

```bash
bash scripts/start.sh
```

启动后在浏览器访问：**http://127.0.0.1:8000**

## 目录结构

```text
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py           # FastAPI 接口、SSE 流式对话与静态托管
│   │   ├── config.py         # 路径配置、默认模型与默认精读提示词
│   │   ├── database.py       # SQLite 持久化（文档、树节点、消息、设置）
│   │   ├── ingestion.py      # PDF / arXiv / 网页抓取与 Chrome SPA 动态渲染
│   │   ├── gemini_client.py  # Antigravity CLI (agy) 流式桥接与精准上下文裁剪
│   │   └── exporter.py       # 双向引用标记的分层 Markdown 导出器
│   └── tests/test_api.py     # 后端接口与导出验证测试
├── frontend/                 # React + TypeScript + Vite + PDF.js + KaTeX
└── scripts/                  # 环境安装、登录向导、前端构建与服务启动脚本
```
