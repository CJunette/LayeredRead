from __future__ import annotations

import json
import re
from typing import Any

from . import database as db


def _extract_hidden_meta(md_text: str, marker: str) -> tuple[str, dict[str, Any] | None]:
    """Extract and strip a hidden <!-- MARKER:{...} --> footer comment if present."""
    pattern = re.compile(rf"<!--\s*{re.escape(marker)}:(.*?)\s*-->", re.DOTALL)
    m = pattern.search(md_text)
    if not m:
        return md_text, None
    raw_json = m.group(1).strip().replace("--\\>", "-->")
    cleaned_md = (md_text[: m.start()] + md_text[m.end() :]).rstrip()
    try:
        parsed = json.loads(raw_json)
        return cleaned_md, parsed if isinstance(parsed, dict) else None
    except Exception:
        return cleaned_md, None


def _strip_export_annotations(reply_md: str) -> str:
    """
    Reverse the cross-reference callouts & inline tags added by exporter.py so the
    restored assistant message matches the clean original Gemini reply.
    """
    text = reply_md.strip()

    # 1. Remove trailing "> 📌 **本条回复引出的下层分支**：" or "> 📌 **Branches spawned from this reply**:" callout
    text = re.sub(
        r"\n*> 📌 \*\*(?:本条回复引出的下层分支|Branches spawned from this reply)\*\*[：:]\s*(?:\n>.*)*\s*$",
        "",
        text,
        flags=re.MULTILINE,
    )

    # 2. Remove block quote start/end fence lines
    text = re.sub(
        r"^[ \t]*> 🔖 \*\*(?:【分支 `[^`]+` · L\d+ 引用范围(?:开始|结束[^】]*)】|\[Branch `[^`]+` · L\d+ Quote (?:Start|End[^\]]*)\])\*\*[ \t]*\n?",
        "",
        text,
        flags=re.MULTILINE,
    )

    # 3. Unwrap inline 「...」`[↳ 分支 1.2 · L2]` / 「...」`[↳ Branch 1.2 · L2]` tags
    # Apply repeatedly in case of nested/adjacent annotations
    inline_re = re.compile(r"「([^」]+?)」`\[↳ (?:分支|Branch) [0-9.]+ · L\d+\]`")
    while True:
        new_text = inline_re.sub(r"\1", text)
        if new_text == text:
            break
        text = new_text

    # 4. Remove trailing section separator "---" if captured
    text = re.sub(r"\n+---\s*$", "", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _unquote_lines(lines: list[str]) -> str:
    out: list[str] = []
    for ln in lines:
        s = ln.lstrip()
        if s.startswith("> "):
            out.append(s[2:])
        elif s == ">":
            out.append("")
        elif s.startswith(">"):
            out.append(s[1:].lstrip())
        else:
            out.append(ln)
    return "\n".join(out).strip()


def _parse_root_messages(section_md: str) -> list[dict[str, str]]:
    """Parse Root Conversation turns from ZH or EN exported Markdown."""
    marker_re = re.compile(
        r"^(?:"
        r"\*\*【(?:默认阅读提示词 / 初始提问|主线追问 \d+)】\*\*"
        r"|\*\*\[(?:Initial Reading Prompt|Default Reading Prompt / Initial Question|Main Follow-up \d+)\]\*\*"
        r"|\*\*【Gemini 回复（[^）】]+）】\*\*"
        r"|\*\*\[Gemini Reply \([^)\]]+\)\]\*\*"
        r")[ \t]*$",
        re.MULTILINE,
    )
    matches = list(marker_re.finditer(section_md))
    messages: list[dict[str, str]] = []
    for idx, m in enumerate(matches):
        header = m.group(0)
        start = m.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(section_md)
        body = section_md[start:end].strip()
        body = re.sub(r"\n+---\s*$", "", body).strip()
        if not body:
            continue
        is_assistant = "Gemini" in header
        if is_assistant:
            body = _strip_export_annotations(body)
            messages.append({"role": "assistant", "content": body})
        else:
            messages.append({"role": "user", "content": body})
    return messages


def _parse_branch_section(body_md: str) -> dict[str, Any]:
    """Parse quote source metadata, quote text, and Q&A turns from a single branch section."""
    # Trim trailing --- divider
    body = re.sub(r"\n+---\s*$", "", body_md.strip()).strip()
    lines = body.splitlines()

    source_kind = "message"
    quote_page: int | None = None
    parent_turn: int | None = None
    quote_text = ""

    idx = 0
    # Skip leading blank lines
    while idx < len(lines) and not lines[idx].strip():
        idx += 1

    # Check for quote source blockquote at top of branch
    if idx < len(lines) and re.match(r"^>\s*\*\*(?:标注来源|Source Quote|Quoted Source)\*\*", lines[idx].strip()):
        header_line = lines[idx].strip()
        if "PDF" in header_line:
            source_kind = "pdf"
            pm = re.search(r"(?:第\s*(\d+)\s*页|p\.(\d+))", header_line)
            if pm:
                quote_page = int(pm.group(1) or pm.group(2))
        else:
            source_kind = "message"
            tm = re.search(r"(?:第\s*(\d+)\s*轮|Turn\s*(\d+))", header_line)
            if tm:
                parent_turn = int(tm.group(1) or tm.group(2))
        idx += 1
        quote_lines: list[str] = []
        while idx < len(lines) and lines[idx].lstrip().startswith(">"):
            quote_lines.append(lines[idx])
            idx += 1
        quote_text = _unquote_lines(quote_lines)

    rest_md = "\n".join(lines[idx:]).strip()

    # Parse user/assistant turns inside branch
    turn_re = re.compile(
        r"^(?:"
        r"(?P<user_prefix>\*\*(?:追问 \d+|Follow-up \d+)\*\*[：:])(?P<user_inline>.*)"
        r"|(?P<asst_prefix>\*\*Gemini (?:回答（[^）]+）|Reply \([^)]+\))\*\*[：:])[ \t]*"
        r")$",
        re.MULTILINE,
    )
    matches = list(turn_re.finditer(rest_md))
    messages: list[dict[str, str]] = []
    for m_idx, m in enumerate(matches):
        end = matches[m_idx + 1].start() if m_idx + 1 < len(matches) else len(rest_md)
        trailing = rest_md[m.end() : end].strip()
        trailing = re.sub(r"\n+---\s*$", "", trailing).strip()
        if m.group("user_prefix"):
            first_line = (m.group("user_inline") or "").strip()
            content = f"{first_line}\n{trailing}".strip() if first_line and trailing else (first_line or trailing)
            if content:
                messages.append({"role": "user", "content": content})
        else:
            content = _strip_export_annotations(trailing)
            if content:
                messages.append({"role": "assistant", "content": content})

    return {
        "source_kind": source_kind,
        "quote_page": quote_page,
        "parent_turn": parent_turn,
        "quote_text": quote_text,
        "messages": messages,
    }


def parse_reading_markdown(md_text: str) -> dict[str, Any]:
    """
    Parse an exported LayeredRead Reading Markdown (.md) — both legacy (no footer)
    and enhanced (with minimal LAYEREDREAD_META_V1 footer) — into a structured restore dict.
    """
    cleaned, meta = _extract_hidden_meta(md_text, "LAYEREDREAD_META_V1")
    cleaned_notes_check, notes_meta = _extract_hidden_meta(cleaned, "LAYEREDREAD_NOTES_META_V1")
    if notes_meta and not meta:
        raise ValueError("这是一份「标注笔记」Markdown，请上传到「导入标注笔记」位置，或同时上传主阅读笔记 .md")
    cleaned = cleaned_notes_check

    # Document title from first H1
    title_match = re.search(r"^#\s+(.+?)\s*$", cleaned, flags=re.MULTILINE)
    title = title_match.group(1).strip() if title_match else "已还原的论文笔记"
    if re.search(r"—\s*(?:标注笔记|Annotated Notes)\s*$", title):
        raise ValueError("这是一份「标注笔记」Markdown，请上传到「标注笔记」区域，或先选择主阅读笔记 .md")

    # Source metadata from header bullets
    source_url: str | None = None
    source_type = (meta or {}).get("source_type") or "url"
    page_count = int((meta or {}).get("page_count") or 0)
    pdf_hint = (meta or {}).get("pdf_hint")

    src_line_m = re.search(r"^- \*\*(?:来源|Source)\*\*[：:]\s*(.+?)\s*$", cleaned, flags=re.MULTILINE)
    if src_line_m:
        src_val = src_line_m.group(1).strip()
        if src_val.startswith(("http://", "https://", "file://")):
            source_url = src_val
            if not meta:
                source_type = "url"
        elif "PDF" in src_val:
            if not meta:
                source_type = "pdf"
            pm = re.search(r"(?:共\s*(\d+)\s*页|\((\d+)\s*pages?\))", src_val)
            if pm and not page_count:
                page_count = int(pm.group(1) or pm.group(2))

    # Locate Root Conversation & Branches sections
    root_hdr = re.search(
        r"^##\s+(?:主对话（[^）]*）|Root Conversation[^\n]*)\s*$",
        cleaned,
        flags=re.MULTILINE,
    )
    branch_hdr = re.search(
        r"^##\s+(?:分层扩展追问记录|Layered Expansion Threads|Layered Follow-up Branches)\s*$",
        cleaned,
        flags=re.MULTILINE,
    )

    root_messages: list[dict[str, str]] = []
    if root_hdr:
        root_start = root_hdr.end()
        root_end = branch_hdr.start() if branch_hdr and branch_hdr.start() > root_start else len(cleaned)
        root_messages = _parse_root_messages(cleaned[root_start:root_end])

    branches: list[dict[str, Any]] = []
    meta_branches: dict[str, Any] = (meta or {}).get("branches") or {}

    if branch_hdr:
        branches_md = cleaned[branch_hdr.end() :]
        heading_re = re.compile(
            r"^#{3,6}\s+([0-9]+(?:\.[0-9]+)*)\s+\[L(\d+)\]\s+(.+?)\s*$",
            flags=re.MULTILINE,
        )
        h_matches = list(heading_re.finditer(branches_md))
        for idx, hm in enumerate(h_matches):
            num = hm.group(1).strip()
            depth = int(hm.group(2))
            b_title = hm.group(3).strip()
            sec_start = hm.end()
            sec_end = h_matches[idx + 1].start() if idx + 1 < len(h_matches) else len(branches_md)
            parsed = _parse_branch_section(branches_md[sec_start:sec_end])

            m_entry = meta_branches.get(num) or {}
            qm: dict[str, Any] = dict(m_entry.get("qm") or {})
            if parsed["quote_page"] and "page" not in qm:
                qm["page"] = parsed["quote_page"]

            parent_num = ".".join(num.split(".")[:-1]) if "." in num else ""
            branches.append(
                {
                    "num": num,
                    "parent_num": parent_num,
                    "depth": depth,
                    "title": b_title,
                    "source_kind": parsed["source_kind"],
                    "quote_text": parsed["quote_text"],
                    "quote_meta": qm or None,
                    "parent_turn": m_entry.get("p_turn") or parsed["parent_turn"],
                    "is_open": bool(m_entry.get("open", True)),
                    "messages": parsed["messages"],
                }
            )

    if not root_messages and not branches:
        raise ValueError("未能从该 Markdown 中识别出 LayeredRead 的主对话或分层追问记录，请确认这是由 LayeredRead 导出的 .md 文件")

    return {
        "title": title,
        "source_type": source_type,
        "source_url": source_url,
        "page_count": page_count,
        "pdf_hint": pdf_hint,
        "root_messages": root_messages,
        "branches": branches,
    }


def parse_notes_markdown(md_text: str) -> list[dict[str, Any]]:
    """
    Parse an exported Annotated Notes Markdown (.md) — both legacy (no footer)
    and enhanced (with LAYEREDREAD_NOTES_META_V1 footer) — into structured notes + citations.
    """
    cleaned, meta = _extract_hidden_meta(md_text, "LAYEREDREAD_NOTES_META_V1")
    meta_notes_list: list[list[dict[str, Any]]] = (meta or {}).get("notes") or []

    note_hdr_re = re.compile(r"^##\s+(\d+)\.\s+(.+?)\s*$", flags=re.MULTILINE)
    matches = list(note_hdr_re.finditer(cleaned))
    if not matches:
        raise ValueError("未能从该 Markdown 中识别出标注笔记条目（应包含 `## 1. 笔记标题` 格式）")

    cit_hdr_re = re.compile(r"^>\s*\*\*(?:引用|Citation)\s+\d+\*\*(?:（|`|\s*\()`([^`]+)`(?:）|\))?[：:]?\s*$")

    parsed_notes: list[dict[str, Any]] = []
    for n_idx, hm in enumerate(matches):
        note_title = hm.group(2).strip()
        sec_start = hm.end()
        sec_end = matches[n_idx + 1].start() if n_idx + 1 < len(matches) else len(cleaned)
        body_raw = re.sub(r"\n+---\s*$", "", cleaned[sec_start:sec_end].strip()).strip()
        lines = body_raw.splitlines()

        citations: list[dict[str, Any]] = []
        body_lines: list[str] = []
        i = 0
        cit_meta_for_note = meta_notes_list[n_idx] if n_idx < len(meta_notes_list) else []

        while i < len(lines):
            cm = cit_hdr_re.match(lines[i].strip())
            if cm:
                src_label = cm.group(1).strip()
                i += 1
                q_lines: list[str] = []
                while i < len(lines) and lines[i].lstrip().startswith(">"):
                    q_lines.append(lines[i])
                    i += 1
                q_text = _unquote_lines(q_lines)

                # Determine source_kind / branch_num / page from visible badge
                source_kind = "message"
                branch_num: str | None = "root"
                page: int | None = None
                if "PDF" in src_label:
                    source_kind = "pdf"
                    branch_num = None
                    pm = re.search(r"(?:第\s*(\d+)\s*页|p\.(\d+))", src_label)
                    if pm:
                        page = int(pm.group(1) or pm.group(2))
                else:
                    bm = re.search(r"(?:分支|Branch)\s+([0-9]+(?:\.[0-9]+)*)", src_label)
                    if bm:
                        branch_num = bm.group(1)
                    else:
                        branch_num = "root"

                # Overlay minimal hidden metadata if available
                c_idx = len(citations)
                c_meta = cit_meta_for_note[c_idx] if c_idx < len(cit_meta_for_note) else {}
                if c_meta.get("sk") in ("pdf", "message"):
                    source_kind = c_meta["sk"]
                if "bn" in c_meta:
                    branch_num = c_meta["bn"]
                qm: dict[str, Any] = dict(c_meta.get("qm") or {})
                if page and "page" not in qm:
                    qm["page"] = page

                citations.append(
                    {
                        "source_kind": source_kind,
                        "branch_num": branch_num,
                        "turn": c_meta.get("turn"),
                        "quote_text": q_text,
                        "quote_meta": qm or None,
                    }
                )
            else:
                body_lines.append(lines[i])
                i += 1

        content = "\n".join(body_lines).strip()
        content = re.sub(r"\n{3,}", "\n\n", content).strip()
        parsed_notes.append(
            {
                "title": note_title,
                "content": content,
                "citations": citations,
            }
        )

    return parsed_notes


def _pick_assistant_message_id(messages: list[dict[str, Any]], turn_idx: int | None) -> str | None:
    assistants = [m for m in messages if m.get("role") == "assistant"]
    if not assistants:
        return None
    if turn_idx and 1 <= turn_idx <= len(assistants):
        return assistants[turn_idx - 1]["id"]
    return assistants[-1]["id"]


def _build_node_num_map(doc: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], dict[str, Any] | None]:
    """Compute branch number ('1', '1.1', ...) -> node dict for an existing document."""
    nodes = doc.get("nodes", [])
    by_parent: dict[str | None, list[dict[str, Any]]] = {}
    root: dict[str, Any] | None = None
    for n in nodes:
        by_parent.setdefault(n.get("parent_id"), []).append(n)
        if n.get("parent_id") is None:
            root = n

    num_to_node: dict[str, dict[str, Any]] = {}
    if root:
        num_to_node["root"] = root

        def walk(pid: str, prefix: str) -> None:
            for idx, child in enumerate(by_parent.get(pid, []), start=1):
                num = f"{prefix}.{idx}" if prefix else f"{idx}"
                num_to_node[num] = child
                walk(child["id"], num)

        walk(root["id"], "")
    return num_to_node, root


def import_notes_into_document(doc_id: str, notes_md: str) -> list[dict[str, Any]]:
    """Parse an Annotated Notes Markdown and attach all notes + citations to an existing document."""
    doc = db.get_document_full(doc_id)
    if not doc:
        raise ValueError("目标文档不存在")
    parsed_notes = parse_notes_markdown(notes_md)
    num_to_node, root = _build_node_num_map(doc)

    created_notes: list[dict[str, Any]] = []
    for pnote in parsed_notes:
        created = db.create_note(
            document_id=doc_id,
            title=pnote["title"],
            content=pnote["content"],
            initial_citation=None,
        )
        for cit in pnote["citations"]:
            sk = cit["source_kind"]
            node_id: str | None = None
            message_id: str | None = None
            qm = dict(cit.get("quote_meta") or {})
            if sk == "message":
                bn = cit.get("branch_num") or "root"
                target_node = num_to_node.get(bn) or root
                if target_node:
                    node_id = target_node["id"]
                    message_id = _pick_assistant_message_id(target_node.get("messages", []), cit.get("turn"))
                    if message_id:
                        qm["message_id"] = message_id
            db.add_citation_to_note(
                note_id=created["id"],
                source_kind=sk,
                quote_text=cit["quote_text"],
                node_id=node_id,
                message_id=message_id,
                quote_meta=qm or None,
            )
        refreshed = db.get_note_with_citations(created["id"])
        if refreshed:
            created_notes.append(refreshed)
    return created_notes


def restore_document_from_parsed(
    parsed: dict[str, Any],
    doc_id: str,
    extracted_text: str = "",
    html_content: str | None = None,
    pdf_filename: str | None = None,
    page_count: int | None = None,
    notes_md: str | None = None,
) -> dict[str, Any]:
    """Persist a parsed Reading Markdown (plus optional Notes Markdown & source content) into SQLite."""
    final_page_count = page_count if page_count is not None else parsed.get("page_count", 0)
    final_source_type = "pdf" if (pdf_filename or parsed.get("source_type") == "pdf") else "url"

    if not extracted_text:
        # Fallback placeholder so root node & display work gracefully even before PDF re-attach
        extracted_text = (
            f"# {parsed['title']}\n\n"
            + (
                "（此记录由 LayeredRead Markdown 还原；关联原 PDF 后即可渲染原版 PDF 并继续基于全文追问。）"
                if final_source_type == "pdf"
                else "（此记录由 LayeredRead Markdown 还原。）"
            )
        )
    if html_content is None and final_source_type == "url":
        html_content = extracted_text

    doc = db.create_document(
        doc_id=doc_id,
        title=parsed["title"],
        source_type=final_source_type,
        extracted_text=extracted_text,
        source_url=parsed.get("source_url"),
        pdf_filename=pdf_filename,
        html_content=html_content,
        page_count=final_page_count,
    )

    root_node = doc["nodes"][0]
    node_by_num: dict[str, dict[str, Any]] = {"": root_node, "root": root_node}
    msgs_by_node_id: dict[str, list[dict[str, Any]]] = {root_node["id"]: []}

    # 1. Restore Root messages
    for m in parsed.get("root_messages", []):
        saved = db.add_message(root_node["id"], m["role"], m["content"])
        msgs_by_node_id[root_node["id"]].append(saved)

    # 2. Restore branches sorted by depth (ensures parent always exists before child!)
    sorted_branches = sorted(
        parsed.get("branches", []),
        key=lambda b: (len(b["num"].split(".")), [int(x) for x in b["num"].split(".")]),
    )
    for b in sorted_branches:
        parent_node = node_by_num.get(b["parent_num"]) or root_node
        parent_msgs = msgs_by_node_id.get(parent_node["id"], [])

        parent_msg_id: str | None = None
        qm = dict(b.get("quote_meta") or {})
        if b["source_kind"] == "message":
            parent_msg_id = _pick_assistant_message_id(parent_msgs, b.get("parent_turn"))
            if parent_msg_id:
                qm["message_id"] = parent_msg_id

        created_node = db.create_branch_node(
            document_id=doc_id,
            parent_id=parent_node["id"],
            source_kind=b["source_kind"],
            quote_text=b.get("quote_text") or b["title"],
            title=b["title"],
            parent_message_id=parent_msg_id,
            quote_meta=qm or None,
        )
        if not b.get("is_open", True):
            db.update_node(created_node["id"], is_open=False)

        node_by_num[b["num"]] = created_node
        msgs_by_node_id[created_node["id"]] = []

        for m in b.get("messages", []):
            saved = db.add_message(created_node["id"], m["role"], m["content"])
            msgs_by_node_id[created_node["id"]].append(saved)

    # 3. Restore optional Annotated Notes .md alongside the Reading .md
    if notes_md and notes_md.strip():
        import_notes_into_document(doc_id, notes_md)

    restored = db.get_document_full(doc_id)
    assert restored is not None
    return restored
