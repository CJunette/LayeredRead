import asyncio
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, AsyncGenerator, Optional

from .config import ROOT_DIR

MAX_TOTAL_PAYLOAD_BYTES = 148_000  # Strictly below agy CLI ~200KB single-message truncation threshold


def _compact_paper_text(raw_text: str) -> str:
    """Strip noisy repetitive markdown links/anchors (e.g. arXiv HTML internal links) while preserving paper text."""
    # Replace [visible text](https://...) with visible text
    cleaned = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", raw_text)
    # Collapse excessive blank lines
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _truncate_utf8_bytes(text: str, max_bytes: int) -> str:
    if max_bytes <= 0:
        return ""
    encoded = text.encode("utf-8")
    if len(encoded) <= max_bytes:
        return text
    return encoded[:max_bytes].decode("utf-8", errors="ignore")


def _recent_history(messages: list[dict[str, Any]], budget: int = 28_000) -> str:
    blocks = []
    remaining = budget
    for message in reversed(messages[-10:]):
        role = '用户' if message['role'] == 'user' else '助手'
        block = f"{role}：\n{message['content']}\n"
        raw = block.encode('utf-8')
        if len(raw) > remaining:
            if remaining > 100:
                blocks.append('...(较早内容已省略)\n' + raw[-(remaining - 80):].decode('utf-8', errors='ignore'))
            break
        blocks.append(block)
        remaining -= len(raw)
    return ''.join(reversed(blocks))


_AUTH_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}
_AUTH_CACHE_TTL = 60.0


def _build_env() -> dict[str, str]:
    env = os.environ.copy()
    local_bin = str(Path.home() / ".local" / "bin")
    existing_path = env.get("PATH", "")
    if local_bin not in existing_path.split(":"):
        env["PATH"] = f"{local_bin}:{existing_path}"
    return env


def resolve_agy_binary() -> tuple[Optional[str], dict[str, str]]:
    """Locate official Antigravity CLI (agy)."""
    env = _build_env()
    default_bin = Path.home() / ".local" / "bin" / "agy"
    if default_bin.exists() and os.access(default_bin, os.X_OK):
        return str(default_bin), env
    found = shutil.which("agy", path=env.get("PATH"))
    return found, env


def _parse_models_output(raw: str) -> list[dict[str, str]]:
    models: list[dict[str, str]] = []
    # Strip ANSI escape codes & carriage returns from spinner output
    cleaned = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", raw)
    for line in cleaned.splitlines():
        if "\r" in line:
            line = line.split("\r")[-1]
        line = line.strip()
        if not line or line.startswith(("⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏", "Fetching")):
            continue
        m = re.match(r"^([a-zA-Z0-9._-]+)(?:\t+|\s{2,})(.+)$", line)
        if m:
            models.append({"slug": m.group(1).strip(), "label": m.group(2).strip()})
    return models


def check_auth_status(force_refresh: bool = False) -> dict[str, Any]:
    now = time.monotonic()
    if not force_refresh and _AUTH_CACHE["data"] is not None and (now - _AUTH_CACHE["ts"]) < _AUTH_CACHE_TTL:
        return _AUTH_CACHE["data"]

    agy_bin, env = resolve_agy_binary()
    cli_installed = agy_bin is not None
    authenticated = False
    models: list[dict[str, str]] = []
    error_detail: Optional[str] = None

    if agy_bin:
        try:
            proc = subprocess.run(
                [agy_bin, "models"],
                capture_output=True,
                text=True,
                timeout=15,
                env=env,
            )
            combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
            models = _parse_models_output(combined)
            if proc.returncode == 0 and len(models) > 0:
                authenticated = True
            else:
                # Fallback: check if ~/.gemini/antigravity-cli or keyring exists
                if proc.returncode == 0:
                    authenticated = True
                else:
                    error_detail = (proc.stderr or proc.stdout or "").strip()[-300:] or None
        except Exception as exc:
            error_detail = str(exc)

    result = {
        "cli_installed": cli_installed,
        "authenticated": authenticated,
        "auth_method": "antigravity_account" if authenticated else "none",
        "account": "Antigravity / Gemini Pro" if authenticated else None,
        "available_models": models,
        "error": error_detail,
        "login_command": f"bash \"{ROOT_DIR / 'scripts' / 'login_gemini.sh'}\"",
    }
    _AUTH_CACHE["ts"] = now
    _AUTH_CACHE["data"] = result
    return result


def resolve_effective_model(requested_model: str) -> str:
    """Validate requested model against live agy models; auto-fallback if retired/removed."""
    req = (requested_model or "").strip()
    auth = check_auth_status()
    available = [m["slug"] for m in auth.get("available_models") or [] if m.get("slug")]
    if not available:
        return req
    if req and req in available:
        return req
    preferred = (
        "gemini-4-carbon-low",
        "gemini-4-neon-low",
        "gemini-4-hydrogen-low",
        "gemini-4-carbon-medium",
        "gemini-4-neon-medium",
    )
    for cand in preferred:
        if cand in available:
            return cand
    return available[0]


def build_hierarchical_context(
    doc: dict[str, Any],
    ancestor_chain: list[dict[str, Any]],
    new_user_prompt: str,
    library_context: str = "",
) -> str:
    """Assemble priority-ordered context strictly within MAX_TOTAL_PAYLOAD_BYTES so user questions are NEVER truncated."""
    current_node = ancestor_chain[-1]
    is_expansion = current_node.get("depth", 0) > 0

    priority_parts: list[str] = []
    if is_expansion:
        priority_parts.append(
            "You are a sharp, objective, critical academic reading assistant.\n"
            "CRITICAL: Do NOT invoke any local tools, shell commands, file reads/writes, or browser tools. Answer directly in pure Markdown based strictly on the provided context.\n"
            "Style guidelines:\n"
            "- Respond in the SAME language as `<current_user_question>` (Chinese if the user writes in Chinese, English if the user writes in English).\n"
            "- Directly address the exact question, pushback, or critique in `<current_user_question>`. NEVER ignore the user's question to mechanically summarize the quoted snippet.\n"
            "- Be concise and high-signal; do not repeat paper background or filler.\n"
            "- Ground claims in the paper and labelled related excerpts without fabrication; format math in standard LaTeX (`$...$` inline, `$$...$$` display)."
        )
    else:
        priority_parts.append(
            "You are a rigorous, concise academic reading assistant.\n"
            "CRITICAL: Do NOT invoke any local tools, shell commands, file reads/writes, or browser tools. Answer directly in pure Markdown based on `<paper_content>` and any labelled related library excerpts.\n"
            "Style guidelines:\n"
            "- Respond in the SAME language as `<current_user_question>` (Chinese if the user writes in Chinese, English if the user writes in English).\n"
            "- Follow `<current_user_question>` faithfully, grounded in the paper and labelled related excerpts without fabrication.\n"
            "- Keep explanations dense, clear, and free of filler; format math in standard LaTeX (`$...$` inline, `$$...$$` display)."
        )

    # 1. Put the user's current question FIRST so it can never be buried or truncated
    priority_parts.append(f"\n<current_user_question>\n{new_user_prompt.strip()}\n</current_user_question>")

    priority_parts.append(
        f"\n<paper_metadata>\n标题: {doc.get('title', '')}\n来源类型: {doc.get('source_type', '')}\n</paper_metadata>"
    )

    # 2. Current branch quote & its own multi-turn history
    if is_expansion:
        meta = current_node.get("quote_meta") or {}
        if current_node.get("source_kind") == "pdf":
            page = meta.get("page")
            src_desc = f"论文 PDF 第 {page} 页原文" if page else "论文 PDF 原文"
        else:
            src_desc = "上层对话回复"

        priority_parts.append("\n<current_expansion_branch>")
        priority_parts.append(f"当前处于第 {current_node['depth']} 层扩展讨论窗口。")
        if current_node.get("quote_text"):
            priority_parts.append(
                f"用户围绕【{src_desc}】中的以下标注片段发起了本窗口讨论（仅作讨论锚点，请以 `<current_user_question>` 为准回应，不要擅自复述解释）："
            )
            priority_parts.append(f"\"\"\"\n{current_node['quote_text']}\n\"\"\"")

        existing_msgs = current_node.get("messages", [])
        if existing_msgs:
            priority_parts.append("\n本扩展窗口内之前的对话历史（请承接上下文，避免重复已经说过的内容）：")
            priority_parts.append(_recent_history(existing_msgs))
        priority_parts.append("</current_expansion_branch>")
    else:
        existing_msgs = current_node.get("messages", [])
        if existing_msgs:
            priority_parts.append("\n<root_conversation_history>")
            priority_parts.append(_recent_history(existing_msgs))
            priority_parts.append("</root_conversation_history>")

    # 3. Ancestor path: ONLY include messages up to and including the exact branch anchor message
    #    (discarding later follow-up turns in parent windows that occurred after the branch point)
    ancestors = ancestor_chain[:-1]
    if ancestors:
        anc_lines: list[str] = ["\n<ancestor_conversation_path>"]
        included_any_ancestor = False
        for i, node in enumerate(ancestors):
            child_in_chain = ancestor_chain[i + 1]
            # If the direct child branched straight from the PDF itself, skip unrelated root chat chatter
            if child_in_chain.get("source_kind") == "pdf" and node.get("depth", 0) == 0:
                continue

            node_msgs = node.get("messages", [])
            anchor_msg_id = child_in_chain.get("parent_message_id")
            if anchor_msg_id:
                anchor_idx = next((idx for idx, m in enumerate(node_msgs) if m["id"] == anchor_msg_id), None)
                relevant_msgs = node_msgs[: anchor_idx + 1] if anchor_idx is not None else node_msgs[:2]
            else:
                relevant_msgs = node_msgs[:2]

            if not relevant_msgs and not node.get("quote_text"):
                continue

            included_any_ancestor = True
            depth = node.get("depth", 0)
            label = "主对话（根节点）" if depth == 0 else f"第 {depth} 层扩展窗口：{node.get('title', '')}"
            anc_lines.append(f"\n--- {label}（仅保留分叉锚点及之前的相关对话） ---")
            if node.get("quote_text"):
                anc_lines.append(f"[该层级标注片段]：{node['quote_text'][:1200]}")
            for m in relevant_msgs:
                role_label = "用户" if m["role"] == "user" else "助手"
                anc_lines.append(f"{role_label}：\n{m['content'][:4500]}\n")

        if included_any_ancestor:
            anc_lines.append("</ancestor_conversation_path>")
            anc_block = "\n".join(anc_lines)
            if len(anc_block.encode("utf-8")) > 28_000:
                anc_block = (
                    _truncate_utf8_bytes(anc_block, 28_000)
                    + "\n...(更早祖先对话已省略)\n</ancestor_conversation_path>"
                )
            priority_parts.append(anc_block)

    if library_context:
        # Reserve room for the main paper and question before adding related papers.
        existing_bytes = len('\n'.join(priority_parts).encode('utf-8'))
        remaining = max(0, MAX_TOTAL_PAYLOAD_BYTES - existing_bytes - len(new_user_prompt.encode('utf-8')) - 22_000)
        if len(library_context.encode('utf-8')) > remaining:
            library_context = _truncate_utf8_bytes(library_context.replace('完整提取文本（不含图片）', '正文摘录（不完整，不含图片）'), max(0, remaining - 200)) + '\n[相关资料因上下文预算已截断]'
        priority_parts.append("\n<related_library_context>\n以下相关资料标明了正文覆盖范围；未标为完整的内容可能只是摘录。在回答中主动指出有依据的跨文献关联，注明文章标题与资料类型；避免把笔记或模型回答当作原文事实，证据不足时明确说明。\n" + library_context + "\n</related_library_context>")

    # 4. Paper content LAST, dynamically budgeted to guarantee total payload stays strictly <= MAX_TOTAL_PAYLOAD_BYTES
    header_block = "\n".join(priority_parts)
    footer_reminder = (
        f"\n\n再次提醒：请直接回答用户的当前问题：\n{new_user_prompt.strip()}"
        if is_expansion
        else ""
    )
    used_bytes = len(header_block.encode("utf-8")) + len(footer_reminder.encode("utf-8")) + 200
    paper_budget = max(20_000, MAX_TOTAL_PAYLOAD_BYTES - used_bytes)

    raw_paper = _compact_paper_text(doc.get("extracted_text") or "")
    if len(raw_paper.encode("utf-8")) > paper_budget:
        paper_text = (
            _truncate_utf8_bytes(raw_paper, paper_budget - 120)
            + "\n\n[...论文后部参考文献/附录因上下文预算已截断...]"
        )
    else:
        paper_text = raw_paper

    return f"{header_block}\n\n<paper_content>\n{paper_text}\n</paper_content>{footer_reminder}"


async def stream_gemini_response(
    full_stdin_payload: str,
    model: str = "",
) -> AsyncGenerator[str, None]:
    """Invoke Antigravity CLI (agy) in headless stream-json mode and yield text deltas."""
    agy_bin, env = resolve_agy_binary()
    if not agy_bin:
        raise RuntimeError(
            "未检测到本机 Antigravity CLI (`agy`)。请运行 `curl -fsSL https://antigravity.google/cli/install.sh | bash` 安装后重试。"
        )

    effective_model = resolve_effective_model(model)
    cli_args = [
        agy_bin,
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--disable-slash-commands",
    ]
    if effective_model:
        cli_args.extend(["--model", effective_model])

    proc = await asyncio.create_subprocess_exec(
        *cli_args,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        cwd=str(ROOT_DIR),
        env=env,
    )

    assert proc.stdin is not None
    assert proc.stdout is not None
    assert proc.stderr is not None

    user_event = json.dumps(
        {"event": "user", "message": {"content": full_stdin_payload}},
        ensure_ascii=False,
    ) + "\n"

    try:
        proc.stdin.write(user_event.encode("utf-8"))
        await proc.stdin.drain()
        proc.stdin.close()
    except Exception:
        pass

    emitted_any = False
    accumulated = ""

    while True:
        line_bytes = await proc.stdout.readline()
        if not line_bytes:
            break
        line = line_bytes.decode("utf-8", errors="replace").strip()
        if not line:
            continue

        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue

        if not isinstance(event, dict):
            continue

        ev_name = event.get("event")
        if ev_name == "step_update":
            upd = event.get("step_update") or {}
            if upd.get("step_type") == "agent_response":
                delta = upd.get("text_delta")
                if isinstance(delta, str) and delta:
                    emitted_any = True
                    accumulated += delta
                    yield delta
        elif ev_name == "result":
            res = event.get("result") or {}
            status = str(res.get("status", "")).upper()
            if status and status != "SUCCESS":
                err_msg = res.get("error") or f"执行状态异常 ({status})"
                raise RuntimeError(f"Antigravity CLI 返回错误：{err_msg}")
            if not emitted_any:
                resp_text = res.get("response")
                if isinstance(resp_text, str) and resp_text.strip():
                    emitted_any = True
                    accumulated = resp_text
                    yield resp_text

    stderr_bytes = await proc.stderr.read()
    stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
    returncode = await proc.wait()

    if returncode != 0 and not emitted_any:
        lower_err = stderr_text.lower()
        if any(k in lower_err for k in ("auth", "login", "sign in", "credential", "unauthenticated")):
            raise RuntimeError(
                "尚未完成 Antigravity / Google 账号授权。请在终端运行 `bash scripts/login_gemini.sh`（或直接运行 `agy`）登录 Google 账号后再试。"
            )
        detail = stderr_text[-800:] if stderr_text else f"退出码 {returncode}"
        raise RuntimeError(f"调用 Antigravity CLI 失败：{detail}")

    if not emitted_any:
        raise RuntimeError("模型未返回任何内容，请检查本地 Antigravity 登录状态或网络连接。")
