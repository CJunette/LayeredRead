import asyncio
import json
import stat
import httpx
import pytest
from fastapi.testclient import TestClient
from app import providers
from app.main import app


def test_configuration_keeps_keys_private(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        payload = {'provider':'openai', 'base_url':'https://api.example.com/v1', 'model':'test-model', 'api_key':'test-secret'}
        response = client.put('/api/providers', json=payload)
        assert response.status_code == 200
        assert response.json()['has_api_key'] and 'test-secret' not in response.text
        assert 'test-secret' not in client.get('/api/providers').text
        assert 'test-secret' not in (tmp_path/'library'/'catalog.json').read_text()
        assert stat.S_IMODE((tmp_path/'model_providers.json').stat().st_mode) == 0o600
        assert client.get('/api/auth/status').json()['auth_method'] == 'api_key'
        assert client.put('/api/settings', json={'default_prompt':'New prompt','gemini_model':'model'}).status_code == 200
        assert client.put('/api/providers', json={**payload,'base_url':'http://example.com'}).status_code == 400
        assert client.put('/api/providers', json=payload, headers={'Origin':'https://evil.example'}).status_code == 403
        client.put('/api/providers', json={**payload,'api_key':'','clear_api_key':True})
        assert client.get('/api/providers').json()['has_api_key'] is False


@pytest.mark.parametrize('provider,stream,expected_path', [
    ('openai', 'data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n', '/v1/chat/completions'),
    ('anthropic', 'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}\n\n', '/v1/messages'),
])
def test_api_streaming(tmp_path, monkeypatch, provider, stream, expected_path):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    providers.update(provider, 'https://api.example.com/v1', 'model', 'secret')
    def handler(request):
        assert request.url.path == expected_path
        assert json.loads(request.content)['stream'] is True
        return httpx.Response(200, text=stream, headers={'Content-Type':'text/event-stream'})
    real_client = httpx.AsyncClient
    monkeypatch.setattr(providers.httpx, 'AsyncClient', lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs))
    async def collect():
        return ''.join([part async for part in providers.stream_response('paper')])
    assert asyncio.run(collect()) == 'hello'
