from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = ROOT_DIR / "data"
PDF_DIR = DATA_DIR / "pdfs"
WEBPAGE_DIR = DATA_DIR / "webpages"
IMG_CACHE_DIR = DATA_DIR / "img_cache"
DB_PATH = DATA_DIR / "reading.db"
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"
PORTABLE_NODE_BIN = ROOT_DIR / ".tools" / "node" / "bin"

DATA_DIR.mkdir(parents=True, exist_ok=True)
PDF_DIR.mkdir(parents=True, exist_ok=True)
WEBPAGE_DIR.mkdir(parents=True, exist_ok=True)
IMG_CACHE_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_GEMINI_MODEL = "gemini-4-carbon-low"

DEFAULT_READING_PROMPT = """请作为一名严谨且善于把复杂概念讲透的资深学术研究助手，阅读我提供的论文/文章内容，并按以下结构给出清晰的中文精读报告：

我需要你critically地评价这篇文章，告诉我它做了什么（任务是什么），以往的工作是怎么解决这个任务的，现在这个工作相较以往有何异同，相较同类型的工作进步在哪里。客观地评价贡献和不足。文章最后展开了什么有意义的讨论。

你需要如实地回答和汇报，不要有任何捏造内容，你的所有结论、数据都应该来自论文本身。如果有需要举例或者比喻说明，你必须明确说清（这不是说要你必须用比喻或者举例说明问题）。

你的回答应该尽可能避免出现独立的、未经解释的专用名词，如果出现了这种名词，你必须附上完整的解释。如果我在后续回答中，出现了对某个名词的回答，就说明这一条没有做好，大概率这个名词后生成的内容我全都不会看。请谨慎表达。

你需要将最少但最有用的表达，让我理解。"""

DEFAULT_READING_PROMPT_EN = """Act as a rigorous senior academic research assistant who excels at explaining complex ideas clearly. Read the provided paper/article and deliver a concise, critical reading report covering:

1. **Task & Problem**: What exact problem does this paper solve?
2. **Prior Work**: How did previous approaches tackle this task, and what were their limitations?
3. **Method & Key Differences**: How does this work compare to prior approaches, and where are its genuine advances?
4. **Objective Critique**: Evaluate both its contributions and its limitations/weaknesses fairly.
5. **Meaningful Discussion**: What notable discussions, caveats, or open directions does the paper raise at the end?

Strict rules:
- Be completely faithful to the paper; do not fabricate any claims or numbers. Clearly label any analogy or illustrative example as such.
- Avoid dropping unexplained technical jargon—whenever a specialized term appears, explain it clearly right away.
- Maximize clarity with the fewest, highest-signal words possible."""
