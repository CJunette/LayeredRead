import json
import re
from datetime import datetime
from typing import Any


def _format_source_badge(node: dict[str, Any], lang: str = "zh") -> str:
    kind = node.get("source_kind")
    meta = node.get("quote_meta") or {}
    if lang == "en":
        if kind == "pdf":
            page = meta.get("page")
            return f"PDF p.{page}" if page else "PDF highlight"
        if kind == "message":
            depth = node.get("depth", 1)
            return "From Root" if depth == 1 else f"From L{depth - 1}"
        return "Root"
    if kind == "pdf":
        page = meta.get("page")
        return f"PDF 第 {page} 页" if page else "PDF 原文标注"
    if kind == "message":
        depth = node.get("depth", 1)
        if depth == 1:
            return "来自主对话标注"
        return f"来自 L{depth - 1} 回复标注"
    return "主对话"


def _quote_block(text: str) -> str:
    lines = text.strip().splitlines()
    return "\n".join(f"> {line}" if line.strip() else ">" for line in lines)


def _demote_reply_headings(md: str) -> str:
    """
    Convert Markdown headings (# .. ######) inside AI replies (outside fenced code blocks)
    into bold titles so the exported document's Markdown heading outline cleanly mirrors ONLY
    the Question Tree hierarchy (Root -> L1 -> L2 -> L3...).
    """
    out: list[str] = []
    in_fence = False
    for line in md.splitlines():
        stripped = line.lstrip()
        if stripped.startswith(("```", "~~~")):
            in_fence = not in_fence
            out.append(line)
            continue
        if not in_fence:
            m = re.match(r"^(#{1,6})\s+(.+?)\s*#*$", line)
            if m:
                title_text = m.group(2).strip()
                # Strip redundant wrapping bold if already bolded
                if title_text.startswith("**") and title_text.endswith("**") and len(title_text) > 4:
                    title_text = title_text[2:-2].strip()
                out.append(f"**{title_text}**")
                continue
        out.append(line)
    return "\n".join(out)


def _normalize_for_match(text: str) -> tuple[str, list[int]]:
    """
    Flatten text to alphanumeric + CJK characters only (dropping Markdown punctuation,
    LaTeX control symbols, quotes, and whitespace) while keeping exact raw char indices.
    This makes matching browser-copied selections (including tables & KaTeX) against raw Markdown rock-solid.
    """
    norm_chars: list[str] = []
    idx_map: list[int] = []
    for i, ch in enumerate(text):
        # Keep CJK unified ideographs & basic ASCII letters/digits (lowercased)
        code = ord(ch)
        is_cjk = 0x4E00 <= code <= 0x9FFF
        is_ascii_alnum = ("a" <= ch <= "z") or ("A" <= ch <= "Z") or ("0" <= ch <= "9")
        if is_cjk or is_ascii_alnum:
            norm_chars.append(ch.lower())
            idx_map.append(i)
    return "".join(norm_chars), idx_map


def _extract_clean_prose_chunks(quote_text: str) -> list[str]:
    """
    Extract clean prose chunks from a browser-copied selection, filtering out KaTeX MathML/HTML
    garbled fragments (single math italic Unicode chars, short formula fragments, lone symbols).
    """
    chunks: list[str] = []
    for raw_line in quote_text.splitlines():
        # Split on tabs (browser-copied table cells) as well as pure KaTeX line breaks
        for piece in raw_line.split("\t"):
            s = piece.strip()
            if not s:
                continue
            # Count CJK chars and normal ASCII words (len >= 3)
            cjk_count = sum(1 for ch in s if 0x4E00 <= ord(ch) <= 0x9FFF)
            ascii_words = re.findall(r"[A-Za-z0-9]{3,}", s)
            if cjk_count >= 4 or (cjk_count >= 2 and len(ascii_words) >= 1) or len(ascii_words) >= 2:
                chunks.append(s)
    return chunks


def _find_anchor(norm_md: str, chunk: str, start_from: int = 0, from_end: bool = False) -> tuple[int, int] | None:
    """Find a prose chunk (or its leading/trailing sub-window) in norm_md starting at start_from."""
    norm_chunk, _ = _normalize_for_match(chunk)
    if len(norm_chunk) < 3:
        return None

    # Candidate windows of decreasing length to tolerate a single inline formula inside a line
    candidates: list[str] = [norm_chunk]
    if len(norm_chunk) > 14:
        if from_end:
            candidates.extend([norm_chunk[-18:], norm_chunk[-12:], norm_chunk[-8:], norm_chunk[:12]])
        else:
            candidates.extend([norm_chunk[:18], norm_chunk[:12], norm_chunk[:8], norm_chunk[-12:]])

    seen: set[str] = set()
    for cand in candidates:
        if len(cand) < 3 or cand in seen:
            continue
        seen.add(cand)
        pos = norm_md.find(cand, start_from)
        if pos != -1:
            return pos, pos + len(cand) - 1
    return None


def _find_quote_span_in_markdown(raw_md: str, quote_text: str) -> tuple[int, int] | None:
    """
    Locate the FULL (raw_start, raw_end) span of `quote_text` inside `raw_md`.
    Uses exact match first, then full normalized match, then start-anchor + end-anchor spanning
    so multi-paragraph selections, tables, and KaTeX-heavy passages match their true full range.
    """
    q = (quote_text or "").strip()
    if len(q) < 2:
        return None

    # 1. Fast exact match
    exact_idx = raw_md.find(q)
    if exact_idx != -1:
        return exact_idx, exact_idx + len(q)

    norm_md, idx_map = _normalize_for_match(raw_md)
    if not norm_md:
        return None

    # 2. Full normalized match (handles single/multi-line quotes without KaTeX duplication)
    norm_full, _ = _normalize_for_match(q)
    if len(norm_full) >= 2:
        pos = norm_md.find(norm_full)
        if pos != -1:
            end_pos = pos + len(norm_full) - 1
            return _expand_to_md_tokens(raw_md, idx_map[pos], idx_map[end_pos] + 1)

    # 3. Start-anchor + End-anchor matching for multi-paragraph / table / KaTeX-containing selections
    chunks = _extract_clean_prose_chunks(q)
    if not chunks:
        return None

    # Find earliest start anchor among first few chunks
    start_norm_idx: int | None = None
    start_anchor_end: int = 0
    for ch in chunks[:4]:
        hit = _find_anchor(norm_md, ch, start_from=0, from_end=False)
        if hit is not None:
            start_norm_idx, start_anchor_end = hit
            break

    if start_norm_idx is None:
        # Fallback: try any substantial chunk
        for ch in sorted(chunks, key=len, reverse=True):
            hit = _find_anchor(norm_md, ch, start_from=0, from_end=False)
            if hit is not None:
                start_norm_idx, start_anchor_end = hit
                break

    if start_norm_idx is None:
        return None

    # Find latest end anchor (after start_norm_idx) among last few chunks
    end_norm_idx: int = start_anchor_end
    if len(chunks) >= 2:
        for ch in reversed(chunks[-5:]):
            hit = _find_anchor(norm_md, ch, start_from=start_norm_idx, from_end=True)
            if hit is not None and hit[1] >= end_norm_idx:
                end_norm_idx = hit[1]
                break

    raw_start = idx_map[start_norm_idx]
    raw_end = idx_map[end_norm_idx] + 1
    return _expand_to_md_tokens(raw_md, raw_start, raw_end)


def _expand_to_md_tokens(raw_md: str, start: int, end: int) -> tuple[int, int]:
    """Expand raw span slightly to avoid splitting **bold**, `code`, or trailing punctuation."""
    while start > 0 and raw_md[start - 1] in ("*", "_", "`"):
        start -= 1
    while end < len(raw_md) and raw_md[end] in ("*", "_", "`", "。", "？", "！", "：", ".", "?", "!", "」", "”", ")"):
        end += 1
    return start, end


def _is_table_line(line: str) -> bool:
    s = line.strip()
    return s.startswith("|") and s.endswith("|") and s.count("|") >= 2


def _snap_block_span_to_safe_lines(raw_md: str, start: int, end: int) -> tuple[int, int]:
    """
    Snap a block span to full line boundaries, and if it touches a Markdown table,
    expand to the full table boundaries so we NEVER split a Markdown table in half!
    """
    lines = raw_md.splitlines(keepends=True)
    if not lines:
        return start, end

    offsets: list[tuple[int, int]] = []
    pos = 0
    for ln in lines:
        offsets.append((pos, pos + len(ln)))
        pos += len(ln)

    start_line = 0
    end_line = len(lines) - 1
    for i, (s, e) in enumerate(offsets):
        if s <= start < e:
            start_line = i
        if s < end <= e:
            end_line = i

    # If start_line or end_line lands inside a Markdown table, expand to keep the table intact
    if _is_table_line(lines[start_line]):
        while start_line > 0 and _is_table_line(lines[start_line - 1]):
            start_line -= 1
    if _is_table_line(lines[end_line]):
        while end_line + 1 < len(lines) and _is_table_line(lines[end_line + 1]):
            end_line += 1

    snapped_start = offsets[start_line][0]
    snapped_end = offsets[end_line][1]
    # Trim trailing newline from snapped_end for cleaner fence placement
    while snapped_end > snapped_start and raw_md[snapped_end - 1] in ("\r", "\n"):
        snapped_end -= 1
    return snapped_start, snapped_end


def _format_clean_quote_excerpt(clean_md: str, branch_num: str, lang: str = "zh") -> str:
    """Keep short/medium quotes in full clean Markdown; gracefully abbreviate giant multi-section quotes."""
    lines = clean_md.strip().splitlines()
    if len(lines) <= 14:
        return clean_md.strip()
    head = "\n".join(lines[:7]).rstrip()
    tail = "\n".join(lines[-3:]).lstrip()
    omitted = len(lines) - 10
    if lang == "en":
        return (
            f"{head}\n\n"
            f"...({omitted} lines omitted — see full span marked `🔖 [Branch {branch_num} Quote Start ~ End]` above)...\n\n"
            f"{tail}"
        )
    return (
        f"{head}\n\n"
        f"...（中间省略 {omitted} 行，完整原文见上层 `🔖 【分支 {branch_num} 引用起 ~ 止】` 标记区间）...\n\n"
        f"{tail}"
    )


def _annotate_parent_message(
    raw_content: str,
    child_entries: list[tuple[str, dict[str, Any]]],
    lang: str = "zh",
) -> tuple[str, dict[str, str]]:
    """
    1. Demote internal AI headings so document outline stays clean.
    2. Compute ALL branch spans on the clean unmodified text first (handling overlapping & nested spans safely!).
    3. Insert inline markers (for short single-line quotes) and block range fences (for multi-line/table quotes).
    4. Return (annotated_markdown, {child_node_id: clean_matched_markdown_quote}).
    """
    base = _demote_reply_headings(raw_content.strip())
    clean_quotes: dict[str, str] = {}

    if not child_entries:
        return base, clean_quotes

    # Phase 1: Locate all spans on unmodified `base`
    inline_spans: list[tuple[int, int, str, int, str]] = []  # (start, end, num, depth, child_id)
    block_spans: list[tuple[int, int, str, int, str]] = []

    for num, child in child_entries:
        depth = child.get("depth", 1)
        quote = (child.get("quote_text") or "").strip()
        if not quote:
            continue

        span = _find_quote_span_in_markdown(base, quote)
        if not span:
            continue

        start, end = span
        matched = base[start:end]
        line_start = base.rfind("\n", 0, start) + 1
        line_end_nl = base.find("\n", end)
        line_end = len(base) if line_end_nl == -1 else line_end_nl
        enclosing_line = base[line_start:line_end]

        is_block = ("\n" in matched) or _is_table_line(enclosing_line) or (len(matched) > 160)
        if is_block:
            b_start, b_end = _snap_block_span_to_safe_lines(base, start, end)
            clean_quotes[child["id"]] = _format_clean_quote_excerpt(base[b_start:b_end], num, lang=lang)
            block_spans.append((b_start, b_end, num, depth, child["id"]))
        else:
            clean_quotes[child["id"]] = matched.strip()
            inline_spans.append((start, end, num, depth, child["id"]))

    # Phase 2: Collect all zero-width insertions on `base` so overlapping nested spans NEVER collide!
    insertions: list[tuple[int, int, str]] = []

    for b_start, b_end, num, depth, _cid in block_spans:
        prefix = "" if (b_start == 0 or base[b_start - 1] == "\n") else "\n"
        if lang == "en":
            insertions.append((b_start, 10, f"{prefix}\n> 🔖 **[Branch `{num}` · L{depth} Quote Start]**\n\n"))
            insertions.append((b_end, 40, f"\n\n> 🔖 **[Branch `{num}` · L{depth} Quote End → see Branch `{num}` below]**\n"))
        else:
            insertions.append(
                (b_start, 10, f"{prefix}\n> 🔖 **【分支 `{num}` · L{depth} 引用范围开始】**\n\n")
            )
            insertions.append(
                (b_end, 40, f"\n\n> 🔖 **【分支 `{num}` · L{depth} 引用范围结束 → 详见下方分支 `{num}`】**\n")
            )

    for s, e, num, depth, _cid in inline_spans:
        if lang == "en":
            insertions.append((s, 20, "「"))
            insertions.append((e, 30, f"」`[↳ Branch {num} · L{depth}]`"))
        else:
            insertions.append((s, 20, "「"))
            insertions.append((e, 30, f"」`[↳ 分支 {num} · L{depth}]`"))

    # Apply insertions from right to left so earlier character offsets remain valid
    insertions.sort(key=lambda item: (item[0], item[1]), reverse=True)
    annotated = base
    for offset, _order, ins_text in insertions:
        annotated = annotated[:offset] + ins_text + annotated[offset:]

    annotated = re.sub(r"\n{3,}", "\n\n", annotated).strip()

    # Phase 3: Append a structured summary callout of all branches forked from this reply
    if lang == "en":
        ref_lines = ["", "> 📌 **Branches spawned from this reply**:"]
        for num, child in child_entries:
            depth = child.get("depth", 1)
            title = (child.get("title") or "Follow-up").replace("\n", " ").strip()
            raw_clean = clean_quotes.get(child["id"]) or (child.get("quote_text") or "")
            quote_one_line = " ".join(raw_clean.replace("\n", " ").split())
            quote_preview = (quote_one_line[:52] + "…") if len(quote_one_line) > 52 else quote_one_line
            if quote_preview:
                ref_lines.append(f"> - **Branch `{num}` [L{depth}]**: quoted `{quote_preview}` → **{title}**")
            else:
                ref_lines.append(f"> - **Branch `{num}` [L{depth}]**: **{title}**")
    else:
        ref_lines = ["", "> 📌 **本条回复引出的下层分支**："]
        for num, child in child_entries:
            depth = child.get("depth", 1)
            title = (child.get("title") or "扩展追问").replace("\n", " ").strip()
            raw_clean = clean_quotes.get(child["id"]) or (child.get("quote_text") or "")
            quote_one_line = " ".join(raw_clean.replace("\n", " ").split())
            quote_preview = (quote_one_line[:52] + "…") if len(quote_one_line) > 52 else quote_one_line
            if quote_preview:
                ref_lines.append(f"> - **分支 `{num}` [L{depth}]**：引用「`{quote_preview}`」 → **{title}**")
            else:
                ref_lines.append(f"> - **分支 `{num}` [L{depth}]**：**{title}**")

    return annotated + "\n" + "\n".join(ref_lines), clean_quotes


def export_document_markdown(doc: dict[str, Any], lang: str = "zh") -> str:
    """Render a document and its full multi-layer question tree into clean, cross-referenced Markdown."""
    is_en = lang == "en"
    nodes: list[dict[str, Any]] = doc.get("nodes", [])
    by_parent: dict[str | None, list[dict[str, Any]]] = {}
    root_node: dict[str, Any] | None = None

    for n in nodes:
        by_parent.setdefault(n.get("parent_id"), []).append(n)
        if n.get("parent_id") is None:
            root_node = n

    node_num: dict[str, str] = {}
    if root_node:
        def assign_nums(parent_id: str, prefix: str) -> None:
            for idx, child in enumerate(by_parent.get(parent_id, []), start=1):
                num = f"{prefix}.{idx}" if prefix else f"{idx}"
                node_num[child["id"]] = num
                assign_nums(child["id"], num)

        assign_nums(root_node["id"], "")

    msg_turn_label: dict[str, str] = {}
    msg_assistant_turn: dict[str, int] = {}
    for n in nodes:
        turn = 0
        assistant_idx = 0
        for m in n.get("messages", []):
            if m["role"] == "user":
                turn += 1
            else:
                assistant_idx += 1
                msg_assistant_turn[m["id"]] = assistant_idx
                msg_turn_label[m["id"]] = (
                    f"Turn {max(1, turn)} Reply" if is_en else f"第 {max(1, turn)} 轮回复"
                )

    branches_by_parent_msg: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for n in nodes:
        pmid = n.get("parent_message_id")
        if pmid and n["id"] in node_num:
            branches_by_parent_msg.setdefault(pmid, []).append((node_num[n["id"]], n))

    clean_quote_by_node: dict[str, str] = {}

    branch_nodes = [n for n in nodes if n.get("depth", 0) > 0]
    max_depth = max((n.get("depth", 0) for n in nodes), default=0)
    exported_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    lines: list[str] = []
    default_title = "Untitled Paper" if is_en else "未命名论文"
    lines.append(f"# {doc.get('title', default_title)}")
    lines.append("")
    if is_en:
        source_desc = doc.get("source_url") or (
            f"Local PDF ({doc.get('page_count', 0)} pages)" if doc.get("source_type") == "pdf" else "Web Article"
        )
        lines.append(f"- **Source**: {source_desc}")
        lines.append(f"- **Exported**: {exported_at}")
        lines.append(f"- **Branches**: {len(branch_nodes)} (Max depth: L{max_depth})")
    else:
        source_desc = doc.get("source_url") or (
            f"本地 PDF（共 {doc.get('page_count', 0)} 页）" if doc.get("source_type") == "pdf" else "网页文章"
        )
        lines.append(f"- **来源**：{source_desc}")
        lines.append(f"- **导出时间**：{exported_at}")
        lines.append(f"- **扩展分支数**：{len(branch_nodes)} 个（最大递归深度：L{max_depth}）")
    lines.append("")

    # 1. Tree overview
    lines.append("## Exploration Overview (Question Tree)" if is_en else "## 探索路径总览（提问树）")
    lines.append("")
    if root_node:
        msg_cnt = len(root_node.get("messages", []))
        lines.append(
            f"- **Root Conversation** ({msg_cnt} messages)"
            if is_en
            else f"- **主对话**（{msg_cnt} 条消息）"
        )

        def render_toc(parent_id: str, indent: int) -> None:
            for child in by_parent.get(parent_id, []):
                num = node_num.get(child["id"], "")
                badge = _format_source_badge(child, lang=lang)
                depth = child.get("depth", 1)
                title = child.get("title", "Follow-up" if is_en else "扩展追问").replace("\n", " ").strip()
                pad = "  " * indent
                lines.append(f"{pad}- `{num}` **[L{depth} · {badge}]** {title}")
                render_toc(child["id"], indent + 1)

        render_toc(root_node["id"], 1)
    lines.append("")
    lines.append("---")
    lines.append("")

    # 2. Root conversation
    lines.append("## Root Conversation (Main Reading & Follow-ups)" if is_en else "## 主对话（原始解读与主线追问）")
    lines.append("")
    if root_node:
        root_msgs = root_node.get("messages", [])
        if not root_msgs:
            lines.append("_No messages yet_" if is_en else "_暂无对话记录_")
            lines.append("")
        else:
            turn = 0
            for m in root_msgs:
                if m["role"] == "user":
                    turn += 1
                    if is_en:
                        label = "Initial Reading Prompt" if turn == 1 else f"Main Follow-up {turn - 1}"
                        lines.append(f"**[{label}]**")
                    else:
                        label = "默认阅读提示词 / 初始提问" if turn == 1 else f"主线追问 {turn - 1}"
                        lines.append(f"**【{label}】**")
                    lines.append("")
                    lines.append(m["content"].strip())
                    lines.append("")
                else:
                    lines.append(
                        f"**[Gemini Reply (Root · Turn {max(1, turn)})]**"
                        if is_en
                        else f"**【Gemini 回复（主对话 · 第 {max(1, turn)} 轮）】**"
                    )
                    lines.append("")
                    child_entries = branches_by_parent_msg.get(m["id"], [])
                    annotated, extracted_quotes = _annotate_parent_message(m["content"], child_entries, lang=lang)
                    clean_quote_by_node.update(extracted_quotes)
                    lines.append(annotated)
                    lines.append("")
                    lines.append("---")
                    lines.append("")

    # 3. Recursive branches (DFS)
    if root_node and by_parent.get(root_node["id"]):
        lines.append("## Layered Expansion Threads" if is_en else "## 分层扩展追问记录")
        lines.append("")

        def render_branch(parent_id: str) -> None:
            for child in by_parent.get(parent_id, []):
                num = node_num.get(child["id"], "")
                depth = child.get("depth", 1)
                heading_level = min(depth + 2, 6)
                hashes = "#" * heading_level
                badge = _format_source_badge(child, lang=lang)
                title = child.get("title", "Follow-up" if is_en else "扩展追问").replace("\n", " ").strip()

                lines.append(f"{hashes} {num} [L{depth}] {title}")
                lines.append("")

                quote = clean_quote_by_node.get(child["id"]) or (child.get("quote_text") or "").strip()
                if quote:
                    parent_num = node_num.get(parent_id)
                    turn_str = msg_turn_label.get(child.get("parent_message_id") or "", "")
                    if is_en:
                        parent_ref = f"Branch {parent_num}" if parent_num else "Root"
                        loc_str = f"{parent_ref} · {turn_str}" if turn_str else parent_ref
                        origin_label = (
                            badge
                            if child.get("source_kind") == "pdf"
                            else f"Quoted from `{loc_str}` at `Branch {num}`"
                        )
                        lines.append(f"> **Source Quote** ({origin_label}):")
                    else:
                        parent_ref = f"分支 {parent_num}" if parent_num else "主对话"
                        loc_str = f"{parent_ref} · {turn_str}" if turn_str else parent_ref
                        origin_label = (
                            badge
                            if child.get("source_kind") == "pdf"
                            else f"对应上层 `{loc_str}` 中 `分支 {num}` 标记处"
                        )
                        lines.append(f"> **标注来源**（{origin_label}）：")
                    lines.append(">")
                    lines.append(_quote_block(quote))
                    lines.append("")

                msgs = child.get("messages", [])
                if not msgs:
                    lines.append("_No Q&A recorded in this branch yet_" if is_en else "_该分支尚无问答记录_")
                    lines.append("")
                else:
                    q_idx = 0
                    for m in msgs:
                        if m["role"] == "user":
                            q_idx += 1
                            lines.append(
                                f"**Follow-up {q_idx}**: {m['content'].strip()}"
                                if is_en
                                else f"**追问 {q_idx}**：{m['content'].strip()}"
                            )
                            lines.append("")
                        else:
                            lines.append(
                                f"**Gemini Reply (Branch `{num}` · Turn {max(1, q_idx)})**:"
                                if is_en
                                else f"**Gemini 回答（分支 `{num}` · 第 {max(1, q_idx)} 轮）**："
                            )
                            lines.append("")
                            child_entries = branches_by_parent_msg.get(m["id"], [])
                            annotated, extracted_quotes = _annotate_parent_message(
                                m["content"], child_entries, lang=lang
                            )
                            clean_quote_by_node.update(extracted_quotes)
                            lines.append(annotated)
                            lines.append("")

                lines.append("---")
                lines.append("")
                render_branch(child["id"])

        render_branch(root_node["id"])

    # Append minimal missing-only structural metadata (HTML comment, hidden in Markdown renderers).
    # Only stores fields NOT already present in the visible Markdown (e.g. PDF rects, exact char
    # offsets, open/hidden window state, source_type & pdf_filename hint) — zero duplicated prose.
    meta_branches: dict[str, dict[str, Any]] = {}
    for n in branch_nodes:
        num = node_num.get(n["id"])
        if not num:
            continue
        entry: dict[str, Any] = {}
        if not n.get("is_open", True):
            entry["open"] = False
        pmid = n.get("parent_message_id")
        if pmid and pmid in msg_assistant_turn:
            entry["p_turn"] = msg_assistant_turn[pmid]
        qm = n.get("quote_meta") or {}
        clean_qm = {
            k: v
            for k, v in qm.items()
            if k in ("page", "rects", "start_offset", "end_offset") and v is not None
        }
        if clean_qm:
            entry["qm"] = clean_qm
        if entry:
            meta_branches[num] = entry

    reading_meta: dict[str, Any] = {
        "v": 1,
        "kind": "reading",
        "source_type": doc.get("source_type", "url"),
    }
    if doc.get("page_count"):
        reading_meta["page_count"] = doc["page_count"]
    if doc.get("pdf_filename"):
        reading_meta["pdf_hint"] = doc["pdf_filename"]
    if meta_branches:
        reading_meta["branches"] = meta_branches

    meta_json = json.dumps(reading_meta, ensure_ascii=False, separators=(",", ":")).replace("-->", "--\\>")
    lines.append(f"<!-- LAYEREDREAD_META_V1:{meta_json} -->")

    return "\n".join(lines).rstrip() + "\n"


def export_notes_markdown(doc: dict[str, Any], lang: str = "zh") -> str:
    """Render ONLY the document's annotated notes and their source-attributed citations into Markdown."""
    is_en = lang == "en"
    nodes: list[dict[str, Any]] = doc.get("nodes", [])
    notes: list[dict[str, Any]] = doc.get("notes", [])

    by_parent: dict[str | None, list[dict[str, Any]]] = {}
    root_node: dict[str, Any] | None = None
    for n in nodes:
        by_parent.setdefault(n.get("parent_id"), []).append(n)
        if n.get("parent_id") is None:
            root_node = n

    node_num: dict[str, str] = {}
    if root_node:
        def assign_nums(parent_id: str, prefix: str) -> None:
            for idx, child in enumerate(by_parent.get(parent_id, []), start=1):
                num = f"{prefix}.{idx}" if prefix else f"{idx}"
                node_num[child["id"]] = num
                assign_nums(child["id"], num)

        assign_nums(root_node["id"], "")

    node_by_id = {n["id"]: n for n in nodes}
    msg_assistant_turn: dict[str, int] = {}
    for n in nodes:
        a_idx = 0
        for m in n.get("messages", []):
            if m.get("role") == "assistant":
                a_idx += 1
                msg_assistant_turn[m["id"]] = a_idx
    total_citations = sum(len(note.get("citations", [])) for note in notes)
    exported_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    default_title = "Untitled Paper" if is_en else "未命名论文"
    doc_title = doc.get("title", default_title)

    lines: list[str] = []
    if is_en:
        lines.append(f"# {doc_title} — Annotated Notes")
        lines.append("")
        if doc.get("source_type") == "pdf":
            lines.append(f"- **Source**: Local PDF ({doc.get('page_count', 0)} pages)")
        elif doc.get("source_url"):
            lines.append(f"- **Source**: {doc['source_url']}")
        lines.append(f"- **Exported**: {exported_at}")
        lines.append(f"- **Summary**: {len(notes)} notes · {total_citations} citations")
    else:
        lines.append(f"# {doc_title} — 标注笔记")
        lines.append("")
        if doc.get("source_type") == "pdf":
            lines.append(f"- **来源**：本地 PDF（共 {doc.get('page_count', 0)} 页）")
        elif doc.get("source_url"):
            lines.append(f"- **来源**：{doc['source_url']}")
        lines.append(f"- **导出时间**：{exported_at}")
        lines.append(f"- **统计**：共 {len(notes)} 条笔记 · {total_citations} 条引用")
    lines.append("")
    lines.append("---")
    lines.append("")

    if not notes:
        lines.append(
            "*(No annotated notes recorded for this paper yet.)*"
            if is_en
            else "*（当前论文暂无标注笔记。）*"
        )
        return "\n".join(lines).rstrip() + "\n"

    for idx, note in enumerate(notes, start=1):
        note_title = (note.get("title") or ("Untitled Note" if is_en else "未命名笔记")).strip()
        lines.append(f"## {idx}. {note_title}")
        lines.append("")
        cits = note.get("citations", [])
        if cits:
            for c_idx, cit in enumerate(cits, start=1):
                meta = cit.get("quote_meta") or {}
                if cit.get("source_kind") == "pdf":
                    page = meta.get("page")
                    src = (f"PDF p.{page}" if page else "PDF") if is_en else (f"PDF 第 {page} 页" if page else "PDF 原文")
                else:
                    nid = cit.get("node_id")
                    bnum = node_num.get(nid or "")
                    if bnum:
                        nd = node_by_id.get(nid or "", {})
                        d_lvl = nd.get("depth", 1)
                        btitle = (nd.get("title") or "").strip()
                        if is_en:
                            src = f"Branch {bnum} [L{d_lvl}]" + (f" · {btitle}" if btitle else "")
                        else:
                            src = f"分支 {bnum} [L{d_lvl}]" + (f" · {btitle}" if btitle else "")
                    else:
                        src = "Root Conversation" if is_en else "原始主对话"
                lines.append(
                    f"> **Citation {c_idx}** (`{src}`):" if is_en else f"> **引用 {c_idx}**（`{src}`）："
                )
                lines.append(">")
                lines.append(_quote_block(cit.get("quote_text", "")))
                lines.append("")
        body = (note.get("content") or "").strip()
        if body:
            lines.append(body)
            lines.append("")
        lines.append("---")
        lines.append("")

    # Append minimal missing-only citation metadata (branch num, reply turn, PDF rects & exact char offsets).
    notes_meta_items: list[list[dict[str, Any]]] = []
    for note in notes:
        cit_metas: list[dict[str, Any]] = []
        for cit in note.get("citations", []):
            cm: dict[str, Any] = {"sk": cit.get("source_kind", "message")}
            if cit.get("source_kind") == "message":
                nid = cit.get("node_id")
                bnum = node_num.get(nid or "")
                cm["bn"] = bnum if bnum else "root"
                mid = cit.get("message_id")
                if mid and mid in msg_assistant_turn:
                    cm["turn"] = msg_assistant_turn[mid]
            qm = cit.get("quote_meta") or {}
            clean_qm = {
                k: v
                for k, v in qm.items()
                if k in ("page", "rects", "start_offset", "end_offset") and v is not None
            }
            if clean_qm:
                cm["qm"] = clean_qm
            cit_metas.append(cm)
        notes_meta_items.append(cit_metas)

    notes_meta = {
        "v": 1,
        "kind": "notes",
        "source_type": doc.get("source_type", "url"),
        "notes": notes_meta_items,
    }
    meta_json = json.dumps(notes_meta, ensure_ascii=False, separators=(",", ":")).replace("-->", "--\\>")
    lines.append(f"<!-- LAYEREDREAD_NOTES_META_V1:{meta_json} -->")

    return "\n".join(lines).rstrip() + "\n"
