from fastapi.testclient import TestClient

from app import database as db
from app.main import app
from app.libraries import context


def test_library_sync_and_retrieval(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    folder = tmp_path / 'library' / 'papers'
    folder.mkdir(parents=True)
    (folder / 'old.md').write_text('Transformer attention is a useful mechanism.', encoding='utf-8')
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        lib = client.post('/api/libraries', json={'path': str(folder)}).json()
        ident = lib['id']
        lib = client.post(f'/api/libraries/{ident}/sync').json()
        old_id = lib['documents'][0]['id']
        root = db.get_document_full(old_id)['nodes'][0]['id']
        db.add_message(root, 'user', 'How does attention work?')
        (folder / 'old.md').rename(folder / 'renamed.md')
        lib = client.post(f'/api/libraries/{ident}/sync').json()
        assert lib['documents'][0]['id'] == old_id
        assert db.get_document_full(old_id)['nodes'][0]['messages'][0]['content']
        (folder / 'new.md').write_text('A new paper about attention.', encoding='utf-8')
        lib = client.post(f'/api/libraries/{ident}/sync').json()
        new_id = next(d['id'] for d in lib['documents'] if d['id'] != old_id)
        assert not context(new_id, 'attention')
        client.patch(f'/api/libraries/{ident}', json={'overview': 'Attention research'})
        client.patch(f'/api/documents/{new_id}/reading-context', json={'joint_reading': True})
        assert (folder / '.layeredread-overview.md').read_text() == 'Attention research'
        result = context(new_id, 'attention')
        assert 'Transformer attention' in result and '阅读记录' in result and old_id in result
        (folder / 'renamed.md').unlink()
        lib = client.post(f'/api/libraries/{ident}/sync').json()
        assert lib['missing'] == ['renamed.md']
        assert db.get_document_full(old_id)['nodes'][0]['messages']
        (folder / 'new.md').write_text('Changed attention text.', encoding='utf-8')
        client.post(f'/api/libraries/{ident}/sync')
        assert db.get_document_row(new_id)['extracted_text'] == 'Changed attention text.'


def test_create_directory_and_batch_organize(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    folder = tmp_path / 'library' / 'new library'
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        response = client.post('/api/libraries', json={'path': str(folder), 'create_directory': True})
        assert response.status_code == 200, response.text
        ident = response.json()['id']
        assert folder.is_dir()
        first = db.create_document('First', 'url', 'text')
        second = db.create_document('Second', 'url', 'text')
        node = first['nodes'][0]['id']
        db.add_message(node, 'user', 'My conversation')
        result = client.post(f'/api/libraries/{ident}/documents/batch', json={'document_ids': [first['id'], second['id']]})
        assert result.status_code == 200
        assert {d['id'] for d in result.json()['documents']} == {first['id'], second['id']}
        assert db.get_document_full(first['id'])['nodes'][0]['messages'][0]['content'] == 'My conversation'
        assert client.post('/api/libraries', json={'path': str(folder), 'create_directory': True}).status_code == 400
        assert client.post(f'/api/libraries/{ident}/documents/batch', json={'document_ids': ['missing']}).status_code == 400
        assert len(client.get(f'/api/libraries/{ident}').json()['documents']) == 2
        assert client.get('/api/libraries', headers={'Origin': 'https://evil.example'}).status_code == 403


def test_browse_local_folder(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    folder = tmp_path / 'library'
    folder.mkdir()
    (folder / 'subfolder').mkdir()
    (folder / 'paper.md').write_text('paper')
    (folder / '.hidden').mkdir()
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        response = client.get('/api/libraries/browse', params={'path': str(folder)})
        assert response.status_code == 200
        data = response.json()
        assert [(e['name'], e['kind']) for e in data['entries']] == [('subfolder', 'folder'), ('未归档阅读', 'folder'), ('paper.md', 'file')]
        assert client.get('/api/libraries/browse', params={'path': str(folder / 'paper.md')}).status_code == 400
        assert client.get('/api/libraries/browse', headers={'Origin':'https://evil.example'}).status_code == 403


def test_archive_updates_and_rebuild(tmp_path, monkeypatch):
    from app import storage
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'live' / 'reading.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        created = db.create_document('Reading title', 'url', 'Full source text')
        doc_id = created['id']
        node = created['nodes'][0]['id']
        db.add_message(node, 'user', 'Question preserved')
        note = db.create_note(doc_id, 'My note', 'Important idea')
        db.add_citation_to_note(note['id'], 'pdf', 'Source quote')
        folder = next((storage.root() / 'articles').glob(f'*--{doc_id}'))
        assert 'Question preserved' in (folder / 'reading.md').read_text()
        assert 'Important idea' in (folder / 'notes.md').read_text()
        import json
        record = json.loads((folder / 'record.json').read_text())
        assert record['messages'][0]['content'] == 'Question preserved'
        assert record['citations'][0]['quote_text'] == 'Source quote'
        archive_root = storage.root()
        restored = storage.rebuild_index(archive_root, tmp_path / 'restored')
        assert restored['documents'] == 1
        monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'restored' / 'reading.db'))
        recovered = db.get_document_full(doc_id)
        assert recovered['nodes'][0]['messages'][0]['content'] == 'Question preserved'
        assert recovered['notes'][0]['citations'][0]['quote_text'] == 'Source quote'


def test_default_library_and_unfiled(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        doc = db.create_document('Unfiled', 'url', 'Source')
        assert [d['id'] for d in client.get('/api/libraries/unfiled').json()['documents']] == [doc['id']]
        first = client.post('/api/libraries/default')
        assert first.status_code == 200
        library = first.json()
        assert (tmp_path / 'library' / '默认阅读库').is_dir()
        assert client.post('/api/libraries/default').json()['id'] == library['id']
        assert len(client.get('/api/libraries').json()) == 2
        assert client.post(f"/api/libraries/{library['id']}/documents", json={'document_id':doc['id']}).status_code == 200
        assert client.get('/api/libraries/unfiled').json()['documents'] == []
        assert client.post(f"/api/libraries/{library['id']}/documents", json={'document_id':doc['id'], 'add':False}).status_code == 200
        assert client.get('/api/libraries/unfiled').json()['documents'][0]['id'] == doc['id']


def test_library_memberships_show_all_libraries(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        doc = db.create_document('Shared reading', 'url', 'text')
        root = tmp_path / 'library'
        first = client.post('/api/libraries', json={'path':str(root / 'First'), 'create_directory':True}).json()
        second = client.post('/api/libraries', json={'path':str(root / 'Second'), 'create_directory':True}).json()
        for lib in (first, second):
            assert client.post(f"/api/libraries/{lib['id']}/documents", json={'document_id':doc['id']}).status_code == 200
        rows = client.get('/api/libraries/memberships').json()['memberships']
        assert {(r['document_id'],r['name']) for r in rows} == {(doc['id'],'First'),(doc['id'],'Second')}
        client.post(f"/api/libraries/{first['id']}/documents", json={'document_id':doc['id'],'add':False})
        assert [r['name'] for r in client.get('/api/libraries/memberships').json()['memberships']] == ['Second']


def test_system_unfiled_membership_invariants(tmp_path, monkeypatch):
    import json
    from app import storage
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        system = next(l for l in client.get('/api/libraries').json() if l['system_unfiled'])
        first = client.post('/api/libraries', json={'path':str(tmp_path/'library'/'A'), 'create_directory':True}).json()
        second = client.post('/api/libraries', json={'path':str(tmp_path/'library'/'B'), 'create_directory':True}).json()
        doc = db.create_document('Automatically unfiled', 'url', 'text')
        doc_id = doc['id']
        def library_ids():
            return {r['library_id'] for r in client.get('/api/libraries/memberships').json()['memberships'] if r['document_id'] == doc_id}
        assert library_ids() == {system['id']}
        for lib in (first, second):
            assert client.post(f"/api/libraries/{lib['id']}/documents", json={'document_id':doc_id}).status_code == 200
        assert library_ids() == {first['id'], second['id']}
        client.post(f"/api/libraries/{first['id']}/documents", json={'document_id':doc_id,'add':False})
        assert library_ids() == {second['id']}
        client.post(f"/api/libraries/{second['id']}/documents", json={'document_id':doc_id,'add':False})
        assert library_ids() == {system['id']}
        assert client.post(f"/api/libraries/{system['id']}/documents", json={'document_id':doc_id,'add':False}).status_code == 400
        record_file = next((storage.root() / 'articles').glob(f'*--{doc_id}/record.json'))
        assert [m['library_id'] for m in json.loads(record_file.read_text())['memberships']] == [system['id']]
        assert client.delete(f'/api/documents/{doc_id}').status_code == 200
        assert not library_ids()
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        assert [l['id'] for l in client.get('/api/libraries').json() if l['system_unfiled']] == [system['id']]


def test_upgrade_from_legacy_database_preserves_reading(tmp_path, monkeypatch):
    import json
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'legacy' / 'reading.db'))
    db.init_db()
    original = db.create_document('Old reading', 'url', 'Original content')
    root_id = original['nodes'][0]['id']
    db.add_message(root_id, 'user', 'Old question')
    note = db.create_note(original['id'], 'Old note', 'Old notes')
    db.add_citation_to_note(note['id'], 'pdf', 'Old quote')
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        system = next(l for l in client.get('/api/libraries').json() if l['system_unfiled'])
        assert [d['id'] for d in client.get('/api/libraries/unfiled').json()['documents']] == [original['id']]
        after = db.get_document_full(original['id'])
        assert after['nodes'][0]['id'] == root_id
        assert after['nodes'][0]['messages'][0]['content'] == 'Old question'
        assert after['notes'][0]['citations'][0]['quote_text'] == 'Old quote'
        records = list((tmp_path/'legacy'/'library'/'articles').glob(f'*--{original["id"]}/record.json'))
        assert len(records) == 1
        record = json.loads(records[0].read_text())
        assert record['memberships'][0]['library_id'] == system['id']
        assert (tmp_path/'legacy'/'library'/'pre-migration-reading.db').exists()
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        assert [l['id'] for l in client.get('/api/libraries').json() if l['system_unfiled']] == [system['id']]
        assert len(client.get('/api/libraries/unfiled').json()['documents']) == 1


def test_per_paper_joint_context_and_first_reading(tmp_path, monkeypatch):
    from app import storage
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        folder = tmp_path / 'library' / 'Topic'
        lib = client.post('/api/libraries', json={'path':str(folder), 'create_directory':True}).json()
        old = db.create_document('Prior', 'url', 'Important shared attention evidence')
        fresh = db.create_document('New attention paper', 'url', 'new attention result')
        client.post(f"/api/libraries/{lib['id']}/documents", json={'document_id':old['id']})
        assert context(fresh['id'], 'attention') == ''
        # Import setup assigns the library and enables context before the first question.
        response = client.patch(f"/api/documents/{fresh['id']}/reading-context", json={'joint_reading':True,'library_id':lib['id']})
        assert response.status_code == 200 and response.json()['joint_reading'] is True
        assert 'Important shared attention evidence' in context(fresh['id'], 'attention')
        assert context(old['id'], 'attention') == ''
        client.patch(f"/api/documents/{fresh['id']}/reading-context", json={'joint_reading':False})
        assert context(fresh['id'], 'attention') == ''
        assert any(d['id'] == fresh['id'] for d in client.get(f"/api/libraries/{lib['id']}").json()['documents'])
        # Re-enable and verify full structured archive and restored index preserve the choice.
        client.patch(f"/api/documents/{fresh['id']}/reading-context", json={'joint_reading':True})
        recovered = storage.rebuild_index(storage.root(), tmp_path / 'recovered')
        assert recovered['documents'] == 2
        monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'recovered' / 'reading.db'))
        assert db.get_document_full(fresh['id'])['joint_reading'] is True
        assert db.get_document_full(old['id'])['joint_reading'] is False


def test_legacy_library_joint_setting_migrates_once(tmp_path, monkeypatch):
    import sqlite3
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    # Construct the original schema before the per-paper column existed.
    with sqlite3.connect(tmp_path / 'test.db') as conn:
        conn.executescript("""
            CREATE TABLE documents(id TEXT PRIMARY KEY,title TEXT NOT NULL,source_type TEXT NOT NULL,source_url TEXT,pdf_filename TEXT,extracted_text TEXT NOT NULL,html_content TEXT,page_count INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
            CREATE TABLE libraries(id TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE,name TEXT NOT NULL,joint INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE library_documents(library_id TEXT NOT NULL,document_id TEXT NOT NULL,relative_path TEXT,digest TEXT,PRIMARY KEY(library_id,document_id));
            INSERT INTO documents VALUES('a','Old','url',NULL,NULL,'text',NULL,0,'now','now');
            INSERT INTO documents VALUES('b','Other','url',NULL,NULL,'text',NULL,0,'now','now');
            INSERT INTO libraries VALUES('lib','/tmp/legacy','Legacy',1);
            INSERT INTO library_documents VALUES('lib','a',NULL,NULL);
        """)
    db.init_db()
    assert db.get_document_row('a')['joint_reading'] == 1
    assert db.get_document_row('b')['joint_reading'] == 0
    with db.get_conn() as c:
        c.execute("UPDATE documents SET joint_reading=0 WHERE id='a'")
    db.init_db()
    assert db.get_document_row('a')['joint_reading'] == 0


def test_first_chat_and_followups_obey_per_paper_switch(tmp_path, monkeypatch):
    import app.main as main
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    payloads = []
    async def fake_stream(prompt, agy_model=''):
        payloads.append(prompt)
        yield 'Answer'
    monkeypatch.setattr(main.providers, 'stream_response', fake_stream)
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        lib = client.post('/api/libraries', json={'path':str(tmp_path/'library'/'Topic'), 'create_directory':True}).json()
        old = db.create_document('Earlier attention', 'url', 'Distinct attention evidence from the earlier article.')
        client.post(f"/api/libraries/{lib['id']}/documents", json={'document_id':old['id']})
        fresh = client.post('/api/documents/text', json={'title':'New paper', 'content':'Current attention study.'}).json()
        client.patch(f"/api/documents/{fresh['id']}/reading-context", json={'joint_reading':True,'library_id':lib['id']})
        node_id = fresh['nodes'][0]['id']
        assert client.post(f'/api/nodes/{node_id}/chat/stream', json={'prompt':'attention'}).status_code == 200
        assert 'Distinct attention evidence' in payloads[-1]
        client.patch(f"/api/documents/{fresh['id']}/reading-context", json={'joint_reading':False})
        assert client.post(f'/api/nodes/{node_id}/chat/stream', json={'prompt':'attention'}).status_code == 200
        assert 'Distinct attention evidence' not in payloads[-1]
        client.patch(f"/api/documents/{fresh['id']}/reading-context", json={'joint_reading':True})
        assert client.post(f'/api/nodes/{node_id}/chat/stream', json={'prompt':'attention'}).status_code == 200
        assert 'Distinct attention evidence' in payloads[-1]
