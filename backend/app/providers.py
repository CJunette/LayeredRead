"""Model provider configuration and streaming, without putting keys in SQLite archives."""
from __future__ import annotations
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
import httpx
from . import database as db
from .config import DATA_DIR
from .gemini_client import stream_gemini_response

DEFAULTS = {'openai': 'https://api.openai.com/v1', 'anthropic': 'https://api.anthropic.com/v1'}


def config_path() -> Path:
    if os.environ.get('READING_DB_PATH'):
        return db._active_db_path().parent / 'model_providers.json'
    return DATA_DIR / 'model_providers.json'


def _read() -> dict:
    path = config_path()
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {'provider': 'agy', 'profiles': {}}


def public_config(provider_override: str | None = None) -> dict:
    cfg = _read()
    provider = provider_override or cfg.get('provider', 'agy')
    if provider not in ('agy', 'openai', 'anthropic'):
        raise ValueError('不支持的模型服务')
    profile = cfg.get('profiles', {}).get(provider, {})
    return {'provider': provider, 'base_url': profile.get('base_url', DEFAULTS.get(provider, '')),
            'model': profile.get('model', ''), 'has_api_key': bool(profile.get('api_key'))}


def update(provider: str, base_url: str = '', model: str = '', api_key: str | None = None, clear_api_key: bool = False) -> dict:
    if provider not in ('agy', 'openai', 'anthropic'):
        raise ValueError('不支持的模型服务')
    cfg = _read()
    cfg['provider'] = provider
    profiles = cfg.setdefault('profiles', {})
    if provider != 'agy':
        base_url = (base_url.strip() or DEFAULTS[provider]).rstrip('/')
        parsed = urlsplit(base_url)
        if not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or not (parsed.scheme == 'https' or (parsed.scheme == 'http' and parsed.hostname in ('localhost', '127.0.0.1', '::1'))):
            raise ValueError('API 地址必须使用 HTTPS，本机服务可使用 HTTP；地址不能包含凭据、查询或片段')
        if not model.strip():
            raise ValueError('请输入模型名称')
        profile = profiles.setdefault(provider, {})
        profile.update(base_url=base_url, model=model.strip())
        if clear_api_key:
            profile.pop('api_key', None)
        elif api_key and api_key.strip():
            profile['api_key'] = api_key.strip()
    path = config_path(); path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix='.provider-', dir=path.parent)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(cfg, f, ensure_ascii=False)
            f.flush(); os.fsync(f.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp): os.unlink(temp)
    return public_config()


async def stream_response(prompt: str, agy_model: str = ''):
    cfg = _read()
    provider = cfg.get('provider', 'agy')
    if provider == 'agy':
        async for delta in stream_gemini_response(prompt, model=agy_model):
            yield delta
        return
    profile = cfg.get('profiles', {}).get(provider, {})
    key, model = profile.get('api_key', ''), profile.get('model', '')
    if not key or not model:
        raise RuntimeError('请在设置中填写 API Key 和模型名称')
    base = profile.get('base_url', DEFAULTS[provider]).rstrip('/')
    headers = {'Content-Type': 'application/json'}
    if provider == 'anthropic':
        url = base + '/messages'
        headers.update({'x-api-key': key, 'anthropic-version': '2023-06-01'})
        payload = {'model': model, 'max_tokens': 4096, 'stream': True, 'messages': [{'role': 'user', 'content': prompt}]}
    else:
        url = base + '/chat/completions'
        headers['Authorization'] = 'Bearer ' + key
        payload = {'model': model, 'stream': True, 'messages': [{'role': 'user', 'content': prompt}]}
    emitted = False
    async with httpx.AsyncClient(timeout=httpx.Timeout(180, connect=20), follow_redirects=False) as client:
        async with client.stream('POST', url, headers=headers, json=payload) as response:
            if response.status_code >= 400:
                # Avoid echoing provider responses that might contain credentials or document content.
                raise RuntimeError(f'模型服务请求失败 (HTTP {response.status_code})，请检查服务地址、模型和密钥')
            async for line in response.aiter_lines():
                if not line.startswith('data:'): continue
                data = line[5:].strip()
                if not data or data == '[DONE]': continue
                try: event = json.loads(data)
                except json.JSONDecodeError: continue
                if event.get('error') or event.get('type') == 'error':
                    raise RuntimeError('模型服务返回错误，请检查服务配置')
                if provider == 'anthropic':
                    delta = event.get('delta', {}) if event.get('type') == 'content_block_delta' else {}
                    text = delta.get('text', '') if delta.get('type') == 'text_delta' else ''
                else:
                    choices = event.get('choices') or []
                    text = (choices[0].get('delta') or {}).get('content', '') if choices else ''
                if isinstance(text, str) and text:
                    emitted = True
                    yield text
    if not emitted:
        raise RuntimeError('模型服务没有返回文本，请检查模型和接口兼容性')
