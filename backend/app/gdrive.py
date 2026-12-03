from __future__ import annotations

import asyncio
import base64
import configparser
import json
import logging
import os
import re
import secrets
import shutil
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx

from .config import DATA_DIR, ROOT_DIR

logger = logging.getLogger(__name__)

GDRIVE_AUTH_PATH = DATA_DIR / "gdrive_auth.json"
RCLONE_CONF_PATH = DATA_DIR / "rclone.conf"
RCLONE_TEMPLATE_PATH = DATA_DIR / "rclone_auth_done.html"
PORTABLE_RCLONE_BIN = ROOT_DIR / ".tools" / "rclone" / "rclone"
RCLONE_REMOTE_NAME = "layeredread_gdrive"

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"
GOOGLE_DRIVE_ABOUT_URL = "https://www.googleapis.com/drive/v3/about"
GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
GOOGLE_DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"

GDRIVE_SCOPES = [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/userinfo.email",
]

# In-memory CSRF state store for optional custom OAuth
_PENDING_STATES: dict[str, dict[str, Any]] = {}

# Active rclone 1-click authorize session
_RCLONE_SESSION: dict[str, Any] = {
    "id": None,
    "proc": None,
    "task": None,
    "status": "idle",  # idle | waiting | done | error
    "error": None,
    "auth_url": None,
}


def find_rclone_binary() -> str | None:
    if PORTABLE_RCLONE_BIN.exists() and os.access(PORTABLE_RCLONE_BIN, os.X_OK):
        return str(PORTABLE_RCLONE_BIN)
    return shutil.which("rclone")


def _auth_path() -> Path:
    env_path = os.environ.get("GDRIVE_AUTH_PATH")
    return Path(env_path) if env_path else GDRIVE_AUTH_PATH


def _rclone_conf_path() -> Path:
    env_path = os.environ.get("RCLONE_CONF_PATH")
    return Path(env_path) if env_path else RCLONE_CONF_PATH


def _load_store() -> dict[str, Any]:
    path = _auth_path()
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_store(data: dict[str, Any]) -> None:
    path = _auth_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _has_rclone_token() -> bool:
    conf = _rclone_conf_path()
    if not conf.exists():
        return False
    cp = configparser.ConfigParser()
    try:
        cp.read(conf, encoding="utf-8")
        return cp.has_section(RCLONE_REMOTE_NAME) and bool(cp.get(RCLONE_REMOTE_NAME, "token", fallback="").strip())
    except Exception:
        return False


def _save_rclone_remote_token(token_json_str: str) -> None:
    conf = _rclone_conf_path()
    conf.parent.mkdir(parents=True, exist_ok=True)
    cp = configparser.ConfigParser()
    if conf.exists():
        try:
            cp.read(conf, encoding="utf-8")
        except Exception:
            pass
    if not cp.has_section(RCLONE_REMOTE_NAME):
        cp.add_section(RCLONE_REMOTE_NAME)
    cp.set(RCLONE_REMOTE_NAME, "type", "drive")
    cp.set(RCLONE_REMOTE_NAME, "scope", "drive")
    cp.set(RCLONE_REMOTE_NAME, "token", token_json_str.strip())
    with conf.open("w", encoding="utf-8") as f:
        cp.write(f)
    try:
        os.chmod(conf, 0o600)
    except OSError:
        pass


def _clear_rclone_remote() -> None:
    conf = _rclone_conf_path()
    if conf.exists():
        conf.unlink(missing_ok=True)


def _ensure_rclone_success_template() -> Path:
    RCLONE_TEMPLATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    html = """<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Google Drive 授权成功</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #0f172a; }
  .card { background: #fff; border: 1px solid #d1fae5; border-radius: 14px; padding: 26px 30px; max-width: 420px; text-align: center; box-shadow: 0 12px 32px rgba(15,23,42,0.08); }
  h3 { margin: 0 0 8px; font-size: 17px; color: #047857; }
  p { margin: 0; font-size: 13.5px; color: #475569; line-height: 1.6; }
</style></head>
<body>
  <div class="card">
    <h3>✅ Google Drive 登录授权成功</h3>
    <p>已成功连接到 LayeredRead，文件正在自动保存。你可以关闭此页面并返回 LayeredRead。</p>
  </div>
  <script>setTimeout(function(){ try { window.close(); } catch(e) {} }, 1200);</script>
</body>
</html>"""
    RCLONE_TEMPLATE_PATH.write_text(html, encoding="utf-8")
    return RCLONE_TEMPLATE_PATH


def _get_client_credentials(store: dict[str, Any]) -> tuple[str, str]:
    client_id = (store.get("client_id") or os.environ.get("GOOGLE_DRIVE_CLIENT_ID") or "").strip()
    client_secret = (store.get("client_secret") or os.environ.get("GOOGLE_DRIVE_CLIENT_SECRET") or "").strip()
    return client_id, client_secret


def parse_google_client_json(raw_json: str) -> tuple[str, str]:
    """Parse a Google Cloud Console OAuth client_secret_*.json (either 'web' or 'installed')."""
    parsed = json.loads(raw_json)
    section = parsed.get("web") or parsed.get("installed") or parsed
    cid = str(section.get("client_id") or "").strip()
    csec = str(section.get("client_secret") or "").strip()
    if not cid or not csec:
        raise ValueError("JSON 中未找到有效的 client_id 或 client_secret")
    return cid, csec


def save_client_config(
    client_id: str | None = None,
    client_secret: str | None = None,
    folder_name: str | None = None,
    client_json: str | None = None,
) -> dict[str, Any]:
    store = _load_store()
    if client_json and client_json.strip():
        cid, csec = parse_google_client_json(client_json)
        store["client_id"] = cid
        store["client_secret"] = csec
    else:
        if client_id is not None and client_id.strip():
            store["client_id"] = client_id.strip()
        if client_secret is not None and client_secret.strip():
            store["client_secret"] = client_secret.strip()

    if folder_name is not None:
        cleaned = folder_name.strip().replace("/", "_").replace("\\", "_")
        store["folder_name"] = cleaned or "LayeredRead"
    elif not store.get("folder_name"):
        store["folder_name"] = "LayeredRead"

    _save_store(store)
    return store


def get_gdrive_status(redirect_uri: str = "http://127.0.0.1:8000/api/gdrive/callback") -> dict[str, Any]:
    store = _load_store()
    rclone_bin = find_rclone_binary()
    rclone_connected = bool(rclone_bin and _has_rclone_token())

    client_id, client_secret = _get_client_credentials(store)
    custom_configured = bool(client_id and client_secret)
    custom_connected = bool(custom_configured and (store.get("refresh_token") or store.get("access_token")))

    # Instant 1-click Google web sign-in is ready whenever rclone is present OR custom OAuth is configured
    configured = bool(rclone_bin or custom_configured)
    connected = bool(rclone_connected or custom_connected)
    auth_mode = "rclone" if rclone_connected else ("custom_oauth" if custom_connected else ("rclone" if rclone_bin else "custom_oauth"))

    client_id_hint = ""
    if client_id:
        client_id_hint = (client_id[:12] + "…" + client_id[-14:]) if len(client_id) > 30 else client_id

    return {
        "configured": configured,
        "connected": connected,
        "auth_mode": auth_mode,
        "instant_login_ready": bool(rclone_bin),
        "account_email": store.get("account_email") if connected else None,
        "folder_name": store.get("folder_name") if "folder_name" in store else "",
        "client_id_hint": client_id_hint,
        "redirect_uri": redirect_uri,
    }


def disconnect_gdrive() -> None:
    _clear_rclone_remote()
    store = _load_store()
    for key in ("access_token", "refresh_token", "expires_at", "account_email", "folder_id"):
        store.pop(key, None)
    _save_store(store)


# ---------- Mode 1 (Default): Instant 1-Click Google Web Sign-In via rclone ----------


async def _stop_existing_rclone_session() -> None:
    task = _RCLONE_SESSION.get("task")
    proc = _RCLONE_SESSION.get("proc")
    if task and not task.done():
        task.cancel()
        try:
            await task
        except BaseException:
            pass
    if proc and proc.returncode is None:
        try:
            proc.terminate()
            await asyncio.wait_for(proc.wait(), timeout=2.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
    _RCLONE_SESSION.update(
        {"id": None, "proc": None, "task": None, "status": "idle", "error": None, "auth_url": None}
    )


async def _fetch_drive_account_email(access_token: str) -> str | None:
    if not access_token:
        return None
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                GOOGLE_DRIVE_ABOUT_URL,
                headers={"Authorization": f"Bearer {access_token}"},
                params={"fields": "user(emailAddress,displayName)"},
            )
            if resp.status_code == 200:
                user = resp.json().get("user") or {}
                return user.get("emailAddress") or user.get("displayName")
    except Exception:
        pass
    return None


def _extract_rclone_token_json(full_output: str) -> str | None:
    """Parse token JSON from rclone authorize stdout (handles both raw JSON and base64-encoded blobs)."""
    m = re.search(r"--->\s*([\s\S]*?)\s*<---", full_output)
    if m:
        payload = m.group(1).strip()
        if payload.startswith("{"):
            json.loads(payload)
            return payload
        # Decode base64 (rclone RawStdEncoding or StdEncoding)
        compact = re.sub(r"\s+", "", payload)
        padded = compact + "=" * ((4 - len(compact) % 4) % 4)
        try:
            decoded = base64.b64decode(padded).decode("utf-8")
            parsed = json.loads(decoded)
            if isinstance(parsed, dict):
                if "token" in parsed:
                    tok = parsed["token"]
                    return tok if isinstance(tok, str) else json.dumps(tok, ensure_ascii=False)
                if "access_token" in parsed:
                    return decoded
        except Exception:
            pass

    # Fallback: scan for any inline JSON object containing access_token
    for cand in re.findall(r"\{[^\n]*\"access_token\"[^\n]*\}", full_output):
        try:
            json.loads(cand)
            return cand
        except Exception:
            continue
    return None


async def _wait_for_rclone_authorize(session_id: str, proc: asyncio.subprocess.Process) -> None:
    collected: list[str] = []
    try:
        assert proc.stdout is not None
        while True:
            raw = await proc.stdout.readline()
            if not raw:
                break
            line = raw.decode("utf-8", errors="replace")
            collected.append(line)

        await proc.wait()
        full_output = "".join(collected)
        token_str = _extract_rclone_token_json(full_output)

        if not token_str:
            logger.warning("rclone authorize finished without token. rc=%s out=%s", proc.returncode, full_output[:600])
            if _RCLONE_SESSION.get("id") == session_id:
                _RCLONE_SESSION["status"] = "error"
                _RCLONE_SESSION["error"] = "未完成 Google 授权或登录被取消，请重试"
            return

        token_obj = json.loads(token_str)
        _save_rclone_remote_token(token_str)
        email = await _fetch_drive_account_email(token_obj.get("access_token", ""))

        store = _load_store()
        store["account_email"] = email or "Google Drive"
        if "folder_name" not in store:
            store["folder_name"] = ""
        _save_store(store)

        if _RCLONE_SESSION.get("id") == session_id:
            _RCLONE_SESSION["status"] = "done"
            _RCLONE_SESSION["error"] = None
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        logger.exception("rclone authorize handler error")
        if _RCLONE_SESSION.get("id") == session_id:
            _RCLONE_SESSION["status"] = "error"
            _RCLONE_SESSION["error"] = f"Google 登录处理失败：{exc}"


async def start_instant_google_login() -> dict[str, Any]:
    rclone_bin = find_rclone_binary()
    if not rclone_bin:
        raise ValueError("未检测到本地 rclone 组件，请改用自定义 OAuth 客户端配置")

    await _stop_existing_rclone_session()
    template_path = _ensure_rclone_success_template()

    # Standard drive scope allows browsing existing Drive folders and saving anywhere user chooses
    cmd = [
        rclone_bin,
        "authorize",
        "drive",
        "--auth-no-open-browser",
        "--template",
        str(template_path),
    ]

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    assert proc.stdout is not None

    auth_url: str | None = None
    startup_lines: list[str] = []
    deadline = time.monotonic() + 8.0
    while time.monotonic() < deadline:
        try:
            raw = await asyncio.wait_for(proc.stdout.readline(), timeout=max(0.2, deadline - time.monotonic()))
        except asyncio.TimeoutError:
            break
        if not raw:
            break
        line = raw.decode("utf-8", errors="replace")
        startup_lines.append(line)
        m = re.search(r"(http://127\.0\.0\.1:\d+/auth\?[^\s]+)", line)
        if m:
            auth_url = m.group(1)
            break

    if not auth_url:
        try:
            proc.terminate()
        except Exception:
            pass
        err_preview = "".join(startup_lines).strip()[:280]
        raise ValueError(f"启动 Google 登录链接失败：{err_preview or '未知错误'}")

    session_id = secrets.token_urlsafe(12)
    task = asyncio.create_task(_wait_for_rclone_authorize(session_id, proc))
    _RCLONE_SESSION.update(
        {
            "id": session_id,
            "proc": proc,
            "task": task,
            "status": "waiting",
            "error": None,
            "auth_url": auth_url,
        }
    )
    return {"session_id": session_id, "auth_url": auth_url}


def get_instant_login_state(session_id: str) -> dict[str, Any]:
    if _RCLONE_SESSION.get("id") != session_id:
        # Even if session rotated, check if connected now
        st = get_gdrive_status()
        return {
            "status": "done" if st["connected"] else "idle",
            "connected": st["connected"],
            "account_email": st["account_email"],
            "folder_name": st["folder_name"],
            "error": None,
        }
    st = get_gdrive_status()
    return {
        "status": _RCLONE_SESSION["status"],
        "connected": st["connected"],
        "account_email": st["account_email"],
        "folder_name": st["folder_name"],
        "error": _RCLONE_SESSION["error"],
    }


def _normalize_drive_path(path: str | None) -> str:
    if not path:
        return ""
    parts = [p.strip() for p in path.replace("\\", "/").split("/") if p.strip() and p.strip() not in (".", "..")]
    return "/".join(parts)


async def list_gdrive_folders(path: str = "") -> dict[str, Any]:
    """List child directories at the given Google Drive path ('' = My Drive root)."""
    norm_path = _normalize_drive_path(path)
    rclone_bin = find_rclone_binary()
    if rclone_bin and _has_rclone_token():
        conf = _rclone_conf_path()
        remote_target = f"{RCLONE_REMOTE_NAME}:{norm_path}" if norm_path else f"{RCLONE_REMOTE_NAME}:"
        proc = await asyncio.create_subprocess_exec(
            rclone_bin,
            "lsjson",
            "--dirs-only",
            "--no-modtime",
            "--no-mimetype",
            "--config",
            str(conf),
            remote_target,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        out, err = await proc.communicate()
        if proc.returncode != 0:
            err_text = err.decode("utf-8", errors="replace").strip()
            if "invalid_grant" in err_text or "token expired" in err_text.lower():
                disconnect_gdrive()
                raise ValueError("Google Drive 授权已失效，请重新登录")
            if "directory not found" in err_text.lower() or "not found" in err_text.lower():
                return {"path": norm_path, "folders": []}
            raise ValueError(f"读取 Google Drive 目录失败：{err_text[:250]}")

        raw_items = json.loads(out.decode("utf-8", errors="replace") or "[]")
        folders = []
        for it in raw_items:
            if not it.get("IsDir"):
                continue
            name = str(it.get("Name") or "").strip()
            if not name:
                continue
            child_path = f"{norm_path}/{name}" if norm_path else name
            folders.append(
                {
                    "id": str(it.get("ID") or child_path),
                    "name": name,
                    "path": child_path,
                }
            )
        folders.sort(key=lambda x: x["name"].lower())
        return {"path": norm_path, "folders": folders}

    # Custom OAuth fallback: list folders under root (or resolved path)
    async with httpx.AsyncClient(timeout=20.0) as client:
        token, _ = await _ensure_valid_access_token(client)
        headers = {"Authorization": f"Bearer {token}"}
        parent_id = "root"
        for segment in (norm_path.split("/") if norm_path else []):
            escaped = _escape_drive_query(segment)
            q = (
                f"name = '{escaped}' and mimeType = 'application/vnd.google-apps.folder' "
                f"and '{parent_id}' in parents and trashed = false"
            )
            r = await client.get(GOOGLE_DRIVE_FILES_URL, headers=headers, params={"q": q, "fields": "files(id,name)", "pageSize": 5})
            files = (r.json().get("files") or []) if r.status_code == 200 else []
            if not files:
                return {"path": norm_path, "folders": []}
            parent_id = files[0]["id"]

        q = (
            f"mimeType = 'application/vnd.google-apps.folder' "
            f"and '{parent_id}' in parents and trashed = false"
        )
        r = await client.get(
            GOOGLE_DRIVE_FILES_URL,
            headers=headers,
            params={"q": q, "fields": "files(id,name)", "pageSize": 100, "orderBy": "name"},
        )
        if r.status_code != 200:
            raise ValueError(f"读取 Google Drive 目录失败 ({r.status_code})")
        folders = []
        for f in r.json().get("files") or []:
            name = str(f.get("name") or "").strip()
            if not name:
                continue
            child_path = f"{norm_path}/{name}" if norm_path else name
            folders.append({"id": f["id"], "name": name, "path": child_path})
        return {"path": norm_path, "folders": folders}


async def create_gdrive_folder(parent_path: str, name: str) -> dict[str, Any]:
    clean_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", (name or "").strip()).strip()
    if not clean_name:
        raise ValueError("文件夹名称不能为空")
    norm_parent = _normalize_drive_path(parent_path)
    new_path = f"{norm_parent}/{clean_name}" if norm_parent else clean_name

    rclone_bin = find_rclone_binary()
    if rclone_bin and _has_rclone_token():
        conf = _rclone_conf_path()
        proc = await asyncio.create_subprocess_exec(
            rclone_bin,
            "mkdir",
            "--config",
            str(conf),
            f"{RCLONE_REMOTE_NAME}:{new_path}",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, err = await proc.communicate()
        if proc.returncode != 0:
            raise ValueError(f"创建文件夹失败：{err.decode('utf-8', errors='replace').strip()[:240]}")
        return {"name": clean_name, "path": new_path}

    async with httpx.AsyncClient(timeout=20.0) as client:
        token, _ = await _ensure_valid_access_token(client)
        parent_id = await _ensure_nested_folder_id(client, token, norm_parent)
        create = await client.post(
            GOOGLE_DRIVE_FILES_URL,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            params={"fields": "id,name"},
            json={
                "name": clean_name,
                "mimeType": "application/vnd.google-apps.folder",
                "parents": [parent_id],
            },
        )
        if create.status_code not in (200, 201):
            raise ValueError(f"创建文件夹失败 ({create.status_code})")
        return {"id": create.json()["id"], "name": clean_name, "path": new_path}


async def _upload_via_rclone(
    filename: str,
    markdown_content: str,
    target_folder: str,
) -> dict[str, Any]:
    rclone_bin = find_rclone_binary()
    if not rclone_bin:
        raise ValueError("未找到 rclone 可执行文件")
    conf = _rclone_conf_path()
    norm_folder = _normalize_drive_path(target_folder)
    remote_path = f"{RCLONE_REMOTE_NAME}:{norm_folder}/{filename}" if norm_folder else f"{RCLONE_REMOTE_NAME}:{filename}"

    # Check if file already existed so we can accurately report created vs updated
    check_proc = await asyncio.create_subprocess_exec(
        rclone_bin,
        "lsjson",
        "--config",
        str(conf),
        remote_path,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    check_out, _ = await check_proc.communicate()
    existed = False
    if check_proc.returncode == 0:
        try:
            items = json.loads(check_out.decode("utf-8", errors="replace") or "[]")
            existed = bool(items)
        except Exception:
            existed = False

    # Upload / overwrite via rclone rcat
    rcat_proc = await asyncio.create_subprocess_exec(
        rclone_bin,
        "rcat",
        "--config",
        str(conf),
        remote_path,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, rcat_err = await rcat_proc.communicate(input=markdown_content.encode("utf-8"))
    if rcat_proc.returncode != 0:
        err_text = rcat_err.decode("utf-8", errors="replace").strip()
        if "invalid_grant" in err_text or "token expired" in err_text.lower():
            disconnect_gdrive()
            raise ValueError("Google Drive 授权已失效，请重新点击按钮完成 Google 网页登录")
        raise ValueError(f"上传到 Google Drive 失败：{err_text[:280]}")

    # Resolve Google Drive file ID so we can provide a direct clickable Drive link
    file_id = ""
    ls_proc = await asyncio.create_subprocess_exec(
        rclone_bin,
        "lsjson",
        "--config",
        str(conf),
        remote_path,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    ls_out, _ = await ls_proc.communicate()
    if ls_proc.returncode == 0:
        try:
            items = json.loads(ls_out.decode("utf-8", errors="replace") or "[]")
            if items and isinstance(items, list):
                file_id = str(items[0].get("ID") or "")
        except Exception:
            pass

    store = _load_store()
    store["folder_name"] = norm_folder
    _save_store(store)

    web_link = f"https://drive.google.com/file/d/{file_id}/view" if file_id else "https://drive.google.com/drive/my-drive"
    return {
        "file_id": file_id,
        "name": filename,
        "web_view_link": web_link,
        "folder_name": norm_folder,
        "account_email": store.get("account_email"),
        "updated": existed,
    }


# ---------- Mode 2 (Optional Fallback): Custom Google Cloud OAuth 2.0 ----------


def build_authorize_url(redirect_uri: str) -> str:
    store = _load_store()
    client_id, client_secret = _get_client_credentials(store)
    if not client_id or not client_secret:
        raise ValueError("尚未配置 Google Drive OAuth 客户端凭据（Client ID / Client Secret）")

    now = time.time()
    for k in [k for k, v in _PENDING_STATES.items() if now - v["created_at"] > 900]:
        _PENDING_STATES.pop(k, None)

    state = secrets.token_urlsafe(24)
    _PENDING_STATES[state] = {"redirect_uri": redirect_uri, "created_at": now}

    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(GDRIVE_SCOPES),
        "access_type": "offline",
        "include_granted_scopes": "true",
        "prompt": "select_account consent",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


async def handle_oauth_callback(code: str, state: str) -> dict[str, Any]:
    pending = _PENDING_STATES.pop(state, None)
    if not pending:
        raise ValueError("登录状态已过期或无效，请重新点击 Google Drive 登录")

    redirect_uri = pending["redirect_uri"]
    store = _load_store()
    client_id, client_secret = _get_client_credentials(store)
    if not client_id or not client_secret:
        raise ValueError("Google Drive OAuth 客户端配置丢失")

    async with httpx.AsyncClient(timeout=25.0) as client:
        token_resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if token_resp.status_code != 200:
            detail = token_resp.text[:300]
            raise ValueError(f"换取 Google 访问令牌失败 ({token_resp.status_code})：{detail}")
        tok = token_resp.json()

        access_token = tok.get("access_token")
        if not access_token:
            raise ValueError("Google 未返回 access_token")

        refresh_token = tok.get("refresh_token") or store.get("refresh_token")
        expires_in = int(tok.get("expires_in", 3600))

        email: str | None = None
        info_resp = await client.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if info_resp.status_code == 200:
            email = info_resp.json().get("email")

    store["access_token"] = access_token
    if refresh_token:
        store["refresh_token"] = refresh_token
    store["expires_at"] = time.time() + max(60, expires_in - 60)
    store["account_email"] = email or store.get("account_email")
    store.pop("folder_id", None)
    if not store.get("folder_name"):
        store["folder_name"] = "LayeredRead"
    _save_store(store)

    return {
        "connected": True,
        "account_email": store.get("account_email"),
        "folder_name": store.get("folder_name"),
    }


async def _ensure_valid_access_token(client: httpx.AsyncClient) -> tuple[str, dict[str, Any]]:
    store = _load_store()
    client_id, client_secret = _get_client_credentials(store)
    if not client_id or not client_secret:
        raise ValueError("尚未配置 Google Drive OAuth 客户端凭据")

    access_token = store.get("access_token")
    refresh_token = store.get("refresh_token")
    expires_at = float(store.get("expires_at") or 0)

    if access_token and time.time() < expires_at:
        return access_token, store

    if not refresh_token:
        raise ValueError("Google Drive 登录已过期，请重新登录授权")

    resp = await client.post(
        GOOGLE_TOKEN_URL,
        data={
            "client_id": client_id,
            "client_secret": client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        },
    )
    if resp.status_code != 200:
        disconnect_gdrive()
        raise ValueError("Google Drive 授权已失效，请重新登录 Google 账号")

    tok = resp.json()
    new_access = tok.get("access_token")
    if not new_access:
        raise ValueError("刷新 Google Drive 访问令牌失败")

    store["access_token"] = new_access
    store["expires_at"] = time.time() + max(60, int(tok.get("expires_in", 3600)) - 60)
    _save_store(store)
    return new_access, store


def _escape_drive_query(val: str) -> str:
    return val.replace("\\", "\\\\").replace("'", "\\'")


async def _ensure_nested_folder_id(
    client: httpx.AsyncClient,
    token: str,
    folder_path: str,
) -> str:
    norm = _normalize_drive_path(folder_path)
    if not norm:
        return "root"
    headers = {"Authorization": f"Bearer {token}"}
    parent_id = "root"
    for segment in norm.split("/"):
        escaped = _escape_drive_query(segment)
        query = (
            f"name = '{escaped}' and mimeType = 'application/vnd.google-apps.folder' "
            f"and trashed = false and '{parent_id}' in parents"
        )
        search = await client.get(
            GOOGLE_DRIVE_FILES_URL,
            headers=headers,
            params={"q": query, "fields": "files(id,name)", "pageSize": 5},
        )
        if search.status_code == 200:
            files = search.json().get("files") or []
            if files:
                parent_id = files[0]["id"]
                continue

        create = await client.post(
            GOOGLE_DRIVE_FILES_URL,
            headers={**headers, "Content-Type": "application/json"},
            params={"fields": "id,name"},
            json={
                "name": segment,
                "mimeType": "application/vnd.google-apps.folder",
                "parents": [parent_id],
            },
        )
        if create.status_code not in (200, 201):
            raise ValueError(f"在 Google Drive 创建文件夹失败 ({create.status_code})：{create.text[:250]}")
        parent_id = create.json()["id"]
    return parent_id


async def upload_markdown_to_gdrive(
    filename: str,
    markdown_content: str,
    folder_name: str | None = None,
) -> dict[str, Any]:
    """Upload (or update existing same-name) Markdown file to the user's Google Drive folder."""
    store = _load_store()
    if folder_name is not None:
        target_folder = _normalize_drive_path(folder_name)
    else:
        target_folder = _normalize_drive_path(store.get("folder_name") or "")

    # Prefer instant rclone token if connected
    if find_rclone_binary() and _has_rclone_token():
        return await _upload_via_rclone(filename, markdown_content, target_folder)

    # Otherwise use custom OAuth token if connected
    async with httpx.AsyncClient(timeout=35.0) as client:
        token, store = await _ensure_valid_access_token(client)
        folder_id = await _ensure_nested_folder_id(client, token, target_folder)

        headers = {"Authorization": f"Bearer {token}"}
        escaped_name = _escape_drive_query(filename)
        existing_q = f"name = '{escaped_name}' and '{folder_id}' in parents and trashed = false"
        search = await client.get(
            GOOGLE_DRIVE_FILES_URL,
            headers=headers,
            params={"q": existing_q, "fields": "files(id,name,webViewLink)", "pageSize": 5},
        )
        existing_files = (search.json().get("files") or []) if search.status_code == 200 else []

        content_bytes = markdown_content.encode("utf-8")

        if existing_files:
            file_id = existing_files[0]["id"]
            upd = await client.patch(
                f"{GOOGLE_DRIVE_UPLOAD_URL}/{file_id}",
                headers={**headers, "Content-Type": "text/markdown; charset=utf-8"},
                params={"uploadType": "media", "fields": "id,name,webViewLink"},
                content=content_bytes,
            )
            if upd.status_code not in (200, 201):
                raise ValueError(f"更新 Google Drive 文件失败 ({upd.status_code})：{upd.text[:250]}")
            res = upd.json()
            updated = True
        else:
            boundary = f"layeredread_{secrets.token_hex(12)}"
            metadata_json = json.dumps(
                {
                    "name": filename,
                    "mimeType": "text/markdown",
                    "parents": [folder_id],
                },
                ensure_ascii=False,
            ).encode("utf-8")

            body = (
                f"--{boundary}\r\n"
                "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            ).encode("utf-8") + metadata_json + (
                f"\r\n--{boundary}\r\n"
                "Content-Type: text/markdown; charset=UTF-8\r\n\r\n"
            ).encode("utf-8") + content_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

            create = await client.post(
                GOOGLE_DRIVE_UPLOAD_URL,
                headers={
                    **headers,
                    "Content-Type": f"multipart/related; boundary={boundary}",
                },
                params={"uploadType": "multipart", "fields": "id,name,webViewLink"},
                content=body,
            )
            if create.status_code not in (200, 201):
                raise ValueError(f"上传到 Google Drive 失败 ({create.status_code})：{create.text[:250]}")
            res = create.json()
            updated = False

        file_id = res["id"]
        web_link = res.get("webViewLink") or f"https://drive.google.com/file/d/{file_id}/view"
        return {
            "file_id": file_id,
            "name": res.get("name") or filename,
            "web_view_link": web_link,
            "folder_name": target_folder,
            "account_email": store.get("account_email"),
            "updated": updated,
        }
