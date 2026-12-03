from __future__ import annotations

import json
import os
import secrets
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx

from .config import DATA_DIR

GDRIVE_AUTH_PATH = DATA_DIR / "gdrive_auth.json"

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"
GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
GOOGLE_DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"

GDRIVE_SCOPES = [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/userinfo.email",
]

# In-memory CSRF state store: state -> {redirect_uri, created_at}
_PENDING_STATES: dict[str, dict[str, Any]] = {}


def _auth_path() -> Path:
    env_path = os.environ.get("GDRIVE_AUTH_PATH")
    return Path(env_path) if env_path else GDRIVE_AUTH_PATH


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
    client_id, client_secret = _get_client_credentials(store)
    configured = bool(client_id and client_secret)
    connected = bool(configured and (store.get("refresh_token") or store.get("access_token")))
    client_id_hint = ""
    if client_id:
        client_id_hint = (client_id[:12] + "…" + client_id[-14:]) if len(client_id) > 30 else client_id
    return {
        "configured": configured,
        "connected": connected,
        "account_email": store.get("account_email") if connected else None,
        "folder_name": store.get("folder_name") or "LayeredRead",
        "client_id_hint": client_id_hint,
        "redirect_uri": redirect_uri,
    }


def disconnect_gdrive() -> None:
    store = _load_store()
    for key in ("access_token", "refresh_token", "expires_at", "account_email", "folder_id"):
        store.pop(key, None)
    _save_store(store)


def build_authorize_url(redirect_uri: str) -> str:
    store = _load_store()
    client_id, client_secret = _get_client_credentials(store)
    if not client_id or not client_secret:
        raise ValueError("尚未配置 Google Drive OAuth 客户端凭据（Client ID / Client Secret）")

    # Prune stale pending states (> 15 min)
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

        # Fetch connected account email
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
    # Clear cached folder_id in case the user switched to a different Google account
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
        # Refresh token revoked or expired — clear tokens so UI prompts fresh login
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


async def _ensure_folder_id(
    client: httpx.AsyncClient,
    token: str,
    folder_name: str,
) -> str:
    headers = {"Authorization": f"Bearer {token}"}
    escaped = _escape_drive_query(folder_name)
    query = (
        f"name = '{escaped}' and mimeType = 'application/vnd.google-apps.folder' "
        "and trashed = false and 'root' in parents"
    )
    search = await client.get(
        GOOGLE_DRIVE_FILES_URL,
        headers=headers,
        params={"q": query, "fields": "files(id,name)", "pageSize": 5},
    )
    if search.status_code == 200:
        files = search.json().get("files") or []
        if files:
            return files[0]["id"]

    # Create folder in Drive root
    create = await client.post(
        GOOGLE_DRIVE_FILES_URL,
        headers={**headers, "Content-Type": "application/json"},
        params={"fields": "id,name"},
        json={
            "name": folder_name,
            "mimeType": "application/vnd.google-apps.folder",
        },
    )
    if create.status_code not in (200, 201):
        raise ValueError(f"在 Google Drive 创建文件夹失败 ({create.status_code})：{create.text[:250]}")
    return create.json()["id"]


async def upload_markdown_to_gdrive(
    filename: str,
    markdown_content: str,
    folder_name: str | None = None,
) -> dict[str, Any]:
    """Upload (or update existing same-name) Markdown file in the user's Google Drive folder."""
    async with httpx.AsyncClient(timeout=35.0) as client:
        token, store = await _ensure_valid_access_token(client)
        target_folder = (folder_name or store.get("folder_name") or "LayeredRead").strip() or "LayeredRead"
        folder_id = await _ensure_folder_id(client, token, target_folder)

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
