from fastapi.testclient import TestClient
from app import database as db, storage
from app.main import app


def setup_shared(client):
    source = db.create_document('Source', 'url', 'Source paper text')
    target = db.create_document('Cited', 'url', 'Cited paper unique information')
    db.add_message(source['nodes'][0]['id'], 'user', 'private source message')
    db.add_message(target['nodes'][0]['id'], 'user', 'private target message')
    node = db.create_shared_citation_branch(source['id'],target['id'],source['nodes'][0]['id'],'pdf','quoted [1]','Shared discussion')
    db.add_message(node['id'],'user','shared question')
    db.add_message(node['id'],'assistant','shared answer')
    return source,target,node


def test_shared_conversation_single_storage_and_recovery(tmp_path,monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path/'data'/'reading.db'))
    with TestClient(app,base_url='http://127.0.0.1:8000') as client:
        source,target,node = setup_shared(client)
        for doc in (source,target):
            full=db.get_document_full(doc['id'])
            shared=next(n for n in full['nodes'] if n['id']==node['id'])
            assert [m['content'] for m in shared['messages']]==['shared question','shared answer']
        with db.get_conn() as c:
            assert c.execute('SELECT COUNT(*) FROM messages WHERE node_id=?',(node['id'],)).fetchone()[0]==2
            assert c.execute('SELECT count(*) FROM archive_dirty').fetchone()[0]==0
        assert 'Cited paper unique information' in db.shared_citation_context(node['id'])
        # Descendants created from the projection still belong to the one shared tree.
        child=db.create_branch_node(target['id'],node['id'],'message','quote','Follow-up')
        db.add_message(child['id'],'assistant','shared child')
        assert any(n['id']==child['id'] for n in db.get_document_full(source['id'])['nodes'])
        assert any(n['id']==child['id'] for n in db.get_document_full(target['id'])['nodes'])
        storage.rebuild_index(storage.root(),tmp_path/'recovered')
        monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'recovered'/'reading.db'))
        assert any(n['id']==child['id'] for n in db.get_document_full(target['id'])['nodes'])


def test_delete_either_paper_retains_only_shared_dialogue(tmp_path,monkeypatch):
    for deleted in ('source','target'):
        path=tmp_path/deleted/'reading.db';monkeypatch.setenv('READING_DB_PATH',str(path))
        with TestClient(app,base_url='http://127.0.0.1:8000') as client:
            source,target,node=setup_shared(client)
            removed, survivor=(source,target) if deleted=='source' else (target,source)
            assert client.delete(f"/api/documents/{removed['id']}").status_code==200
            full=db.get_document_full(survivor['id'])
            shared=next(n for n in full['nodes'] if n['id']==node['id'])
            assert [m['content'] for m in shared['messages']]==['shared question','shared answer']
            all_text=' '.join(m['content'] for n in full['nodes'] for m in n['messages'])
            assert f'private {deleted} message' not in all_text


def test_verified_warning_still_allows_shared_discussion(tmp_path,monkeypatch):
    monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'reading.db'))
    with TestClient(app,base_url='http://127.0.0.1:8000') as client:
        source=db.create_document('Source','url','References\n[1] A. Paper DOI: 10.1234/correct')
        target=db.create_document('Wrong title','url','Candidate text DOI: 10.1234/wrong')
        result=client.post(f"/api/documents/{source['id']}/citations/verify-document",json={'citation':'[1]','target_document_id':target['id'],'expected_title':''}).json()
        assert result['comparison']['status']=='mismatch'
        r=client.post(f"/api/documents/{source['id']}/shared-citation",json={'target_document_id':target['id'],'parent_id':source['nodes'][0]['id'],'source_kind':'pdf','quote_text':'[1]','title':'Shared'})
        assert r.status_code==200
        assert any(n['id']==r.json()['id'] for n in db.get_document_full(target['id'])['nodes'])


def test_shared_stream_and_recover_after_deletion(tmp_path,monkeypatch):
    import app.main as main
    calls=[]
    async def fake_stream(prompt, agy_model=''):
        calls.append(prompt)
        yield 'One generated answer'
    monkeypatch.setattr(main.providers, 'stream_response',fake_stream)
    monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'data'/'reading.db'))
    with TestClient(app,base_url='http://127.0.0.1:8000') as client:
        source,target,node=setup_shared(client)
        response=client.post(f"/api/nodes/{node['id']}/chat/stream",json={'prompt':'Explain shared details'})
        assert response.status_code==200 and len(calls)==1
        assert 'Source paper text' in calls[0] and 'Cited paper unique information' in calls[0]
        for doc in (source,target):
            projected=next(n for n in db.get_document_full(doc['id'])['nodes'] if n['id']==node['id'])
            assert projected['messages'][-1]['content']=='One generated answer'
        client.delete(f"/api/documents/{source['id']}")
        storage.rebuild_index(storage.root(),tmp_path/'recovered')
        monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'recovered'/'reading.db'))
        recovered=db.get_document_full(target['id'])
        shared=next(n for n in recovered['nodes'] if n['id']==node['id'])
        assert shared['messages'][-1]['content']=='One generated answer'
        assert db.get_document_row(source['id']) is None


def test_webpage_candidate_is_unfiled_and_warning_is_advisory(tmp_path,monkeypatch):
    import app.main as main
    monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'reading.db'))
    async def fake_ingest(url):
        return {'doc_id':'web-candidate','title':'Different Article','source_type':'url','source_url':'https://doi.org/10.1234/wrong','pdf_filename':None,'extracted_text':'candidate article','html_content':'candidate article','page_count':0}
    monkeypatch.setattr(main,'ingest_url',fake_ingest)
    with TestClient(app,base_url='http://127.0.0.1:8000') as client:
        source=db.create_document('Source','url','References\n[1] A. Title. DOI:10.1234/expected')
        response=client.post('/api/documents/url',json={'url':'https://doi.org/10.1234/wrong'})
        assert response.status_code==200
        target=response.json()
        assert any(d['id']==target['id'] for d in client.get('/api/libraries/unfiled').json()['documents'])
        check=client.post(f"/api/documents/{source['id']}/citations/verify-document",json={'citation':'[1]','target_document_id':target['id']}).json()
        assert check['comparison']['status']=='mismatch'
        created=client.post(f"/api/documents/{source['id']}/shared-citation",json={'target_document_id':target['id'],'parent_id':source['nodes'][0]['id'],'source_kind':'pdf','quote_text':'[1]','title':'Proceed after warning'})
        assert created.status_code==200


def test_shared_archive_recovers_after_cited_paper_deleted(tmp_path,monkeypatch):
    monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'data'/'reading.db'))
    with TestClient(app,base_url='http://127.0.0.1:8000') as client:
        source,target,node=setup_shared(client)
        private_branch=db.create_branch_node(target['id'],target['nodes'][0]['id'],'message','unrelated','private branch')
        db.add_message(private_branch['id'],'user','private branch message')
        client.delete(f"/api/documents/{target['id']}")
        storage.rebuild_index(storage.root(),tmp_path/'recovered')
        monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'recovered'/'reading.db'))
        recovered=db.get_document_full(source['id'])
        shared=next(n for n in recovered['nodes'] if n['id']==node['id'])
        assert [m['content'] for m in shared['messages']]==['shared question','shared answer']
        assert all(n['id']!=private_branch['id'] for n in recovered['nodes'])
        assert db.get_document_row(target['id']) is None


def test_nested_shared_threads_survive_owner_deletion_and_recovery(tmp_path,monkeypatch):
    monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'data'/'reading.db'))
    with TestClient(app,base_url='http://127.0.0.1:8000') as client:
        source,target,outer=setup_shared(client)
        third=db.create_document('Third','url','Third paper evidence')
        # The cited-paper projection can itself cite a third paper.
        nested=db.create_shared_citation_branch(target['id'],third['id'],outer['id'],'message','nested quote','Nested')
        db.add_message(nested['id'],'assistant','nested shared answer')
        for doc in (source,target,third):
            assert any(n['id']==nested['id'] for n in db.get_document_full(doc['id'])['nodes'])
        context=db.shared_citation_context(nested['id'])
        assert 'Cited paper unique information' in context and 'Third paper evidence' in context
        client.delete(f"/api/documents/{source['id']}")
        assert any(n['id']==outer['id'] for n in db.get_document_full(target['id'])['nodes'])
        assert any(n['id']==nested['id'] for n in db.get_document_full(target['id'])['nodes'])
        assert any(n['id']==nested['id'] for n in db.get_document_full(third['id'])['nodes'])
        storage.rebuild_index(storage.root(),tmp_path/'recovered')
        monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'recovered'/'reading.db'))
        assert any(n['id']==nested['id'] for n in db.get_document_full(target['id'])['nodes'])
        assert any(n['id']==nested['id'] for n in db.get_document_full(third['id'])['nodes'])


def test_batch_citations_are_independent_and_atomic(tmp_path,monkeypatch):
    import app.main as main
    calls=[]
    async def fake_stream(prompt, agy_model=''):
        calls.append(prompt)
        yield 'answer'
    monkeypatch.setattr(main.providers,'stream_response',fake_stream)
    monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'reading.db'))
    with TestClient(app,base_url='http://127.0.0.1:8000') as client:
        source=db.create_document('Source','url','Source material')
        one=db.create_document('First','url','FIRST UNIQUE TEXT')
        two=db.create_document('Second','url','SECOND UNIQUE TEXT')
        payload={'target_document_ids':[one['id'],two['id']],'parent_id':source['nodes'][0]['id'],'source_kind':'pdf','quote_text':'[1, 2]','title':'Compare'}
        bad=client.post(f"/api/documents/{source['id']}/shared-citations",json={**payload,'target_document_ids':[one['id'],'missing']})
        assert bad.status_code==400 and len(db.get_document_full(source['id'])['nodes'])==1
        result=client.post(f"/api/documents/{source['id']}/shared-citations",json=payload)
        assert result.status_code==200
        nodes=result.json()['nodes']
        assert len(nodes)==2 and nodes[0]['id']!=nodes[1]['id']
        full=db.get_document_full(source['id'])
        grouped=[n for n in full['nodes'] if n['id'] in {x['id'] for x in nodes}]
        assert len(grouped)==2 and grouped[0]['parent_id']==grouped[1]['parent_id']
        for node in nodes:
            assert client.post(f"/api/nodes/{node['id']}/chat/stream",json={'prompt':'Explain'}).status_code==200
        assert len(calls)==2
        assert 'FIRST UNIQUE TEXT' in calls[0] and 'SECOND UNIQUE TEXT' not in calls[0]
        assert 'SECOND UNIQUE TEXT' in calls[1] and 'FIRST UNIQUE TEXT' not in calls[1]
        assert any(n['id']==nodes[0]['id'] for n in db.get_document_full(one['id'])['nodes'])
        assert any(n['id']==nodes[1]['id'] for n in db.get_document_full(two['id'])['nodes'])
        storage.rebuild_index(storage.root(),tmp_path/'batch-recovered')
        monkeypatch.setenv('READING_DB_PATH',str(tmp_path/'batch-recovered'/'reading.db'))
        recovered=[n for n in db.get_document_full(source['id'])['nodes'] if n['id'] in {x['id'] for x in nodes}]
        assert len(recovered)==2 and recovered[0]['parent_id']==recovered[1]['parent_id']


def test_nested_deletion_preserves_intersection_for_all_survivors(tmp_path,monkeypatch):
    for deleted_name in ('source','target','third'):
        path=tmp_path/deleted_name/'data'/'reading.db'
        monkeypatch.setenv('READING_DB_PATH',str(path))
        with TestClient(app,base_url='http://127.0.0.1:8000') as client:
            source,target,outer=setup_shared(client)
            third=db.create_document('Third','url','Third content')
            nested=db.create_shared_citation_branch(target['id'],third['id'],outer['id'],'message','nested','Nested')
            db.add_message(nested['id'],'assistant','common nested content')
            docs={'source':source,'target':target,'third':third}
            assert client.delete(f"/api/documents/{docs[deleted_name]['id']}").status_code==200
            for name,doc in docs.items():
                if name!=deleted_name:
                    assert any(any(m['content']=='common nested content' for m in n['messages']) for n in db.get_document_full(doc['id'])['nodes'])
            archive=storage.root()
            storage.rebuild_index(archive,tmp_path/deleted_name/'recovered')
            monkeypatch.setenv('READING_DB_PATH',str(tmp_path/deleted_name/'recovered'/'reading.db'))
            for name,doc in docs.items():
                if name!=deleted_name:
                    assert any(any(m['content']=='common nested content' for m in n['messages']) for n in db.get_document_full(doc['id'])['nodes'])


def test_shared_notes_survive_either_owner_and_recovery(tmp_path, monkeypatch):
    for owner_side, deleted_side in [('source','source'), ('target','target'), ('source','target'), ('target','source')]:
        path = tmp_path / (owner_side + deleted_side)
        monkeypatch.setenv('READING_DB_PATH', str(path / 'reading.db'))
        with TestClient(app, base_url='http://127.0.0.1:8000') as client:
            source, target, node = setup_shared(client)
            docs = {'source': source, 'target': target}
            owner = docs[owner_side]
            message = next(n for n in db.get_document_full(owner['id'])['nodes'] if n['id']==node['id'])['messages'][-1]
            payload = {'title': 'Shared note', 'initial_citation': {'source_kind':'message', 'node_id':node['id'], 'message_id':message['id'], 'quote_text':'shared answer'}}
            response = client.post(f"/api/documents/{owner['id']}/notes", json=payload)
            assert response.status_code == 200, response.text
            note_id = response.json()['id']
            private = db.create_note(owner['id'], 'Private note')
            for doc in docs.values():
                notes = db.get_document_full(doc['id'])['notes']
                assert note_id in [n['id'] for n in notes]
                assert (private['id'] in [n['id'] for n in notes]) == (doc['id'] == owner['id'])
            client.patch(f'/api/notes/{note_id}', json={'content':'Edited once'})
            assert next(n for n in db.get_document_full(docs['target']['id'])['notes'] if n['id']==note_id)['content']=='Edited once'
            bad=client.post(f'/api/notes/{note_id}/citations',json={'source_kind':'pdf','quote_text':'private passage'})
            assert bad.status_code == 400
            assert client.delete(f"/api/documents/{docs[deleted_side]['id']}").status_code == 200
            survivor = docs['target' if deleted_side=='source' else 'source']
            notes=db.get_document_full(survivor['id'])['notes']
            assert any(n['id']==note_id and n['content']=='Edited once' for n in notes)
            assert (private['id'] in [n['id'] for n in notes]) == (survivor['id'] == owner['id'])
            storage.rebuild_index(storage.root(),path/'recovered')
            monkeypatch.setenv('READING_DB_PATH',str(path/'recovered'/'reading.db'))
            notes=db.get_document_full(survivor['id'])['notes']
            assert any(n['id']==note_id and n['content']=='Edited once' for n in notes)


def test_cited_context_includes_full_paper_when_it_fits(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'reading.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        source, target, node = setup_shared(client)
        text = 'start ' + 'evidence ' * 7000 + ' final-page-evidence'
        with db.get_conn() as conn:
            conn.execute('UPDATE documents SET extracted_text=? WHERE id=?', (text,target['id']))
        context = db.shared_citation_context(node['id'])
        assert '完整提取文本（不含图片）' in context
        assert 'final-page-evidence' in context
        with db.get_conn() as conn:
            conn.execute('UPDATE documents SET extracted_text=? WHERE id=?', (text * 3,target['id']))
        assert '正文摘录（不完整，不含图片）' in db.shared_citation_context(node['id'])


def test_redirect_access_denial_is_not_imported(tmp_path, monkeypatch):
    from app import ingestion
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'reading.db'))
    async def blocked(url):
        return b'<html><title>Access Denied</title><body>You have been blocked</body></html>', 'text/html', 'utf-8', 'https://publisher.example/blocked'
    monkeypatch.setattr(ingestion, '_fetch_url_bytes', blocked)
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        before = len(db.list_documents())
        result = client.post('/api/documents/url', json={'url':'https://doi.org/10.1234/test'})
        assert result.status_code == 400
        assert '更换网页来源或提供 PDF' in result.json()['detail']
        assert len(db.list_documents()) == before


def test_redirected_page_uses_final_url_for_assets(tmp_path, monkeypatch):
    from app import ingestion
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'reading.db'))
    monkeypatch.setattr(ingestion, 'WEBPAGE_DIR', tmp_path/'pages')
    async def fetch(url):
        return b'<html><head><title>Research paper</title></head><body><article><p>' + b'Research evidence. ' * 40 + b'</p></article></body></html>', 'text/html', 'utf-8', 'https://publisher.example/articles/paper'
    monkeypatch.setattr(ingestion, '_fetch_url_bytes', fetch)
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        result = client.post('/api/documents/url', json={'url':'https://doi.org/10.1234/test'})
        assert result.status_code == 200, result.text
        doc = result.json()
        assert doc['source_url'] == 'https://publisher.example/articles/paper'
        assert 'https://publisher.example/articles/paper' in (tmp_path/'pages'/f"{doc['id']}.html").read_text()


def test_long_shared_history_stays_within_prompt_budget():
    from app.gemini_client import build_hierarchical_context, MAX_TOTAL_PAYLOAD_BYTES
    node={'depth':1,'source_kind':'message','quote_text':'short quote','messages':[{'role':'assistant','content':'历史' * 30000}]}
    doc={'title':'Source','source_type':'pdf','extracted_text':'source ' * 40000}
    related='<cited_paper>完整提取文本（不含图片）' + 'citation ' * 30000 + '</cited_paper>'
    prompt=build_hierarchical_context(doc,[node],'请解释当前问题',related)
    assert len(prompt.encode('utf-8')) <= MAX_TOTAL_PAYLOAD_BYTES
    assert '请解释当前问题' in prompt
    assert '相关资料因上下文预算已截断' in prompt
    assert '完整提取文本（不含图片）' not in prompt


def test_nested_shared_note_visible_in_every_participating_paper(tmp_path, monkeypatch):
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'reading.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        source, target, parent = setup_shared(client)
        third = db.create_document('Third', 'url', 'Third paper')
        child = db.create_shared_citation_branch(target['id'], third['id'], parent['id'], 'message', 'quoted', 'Nested')
        msg = db.add_message(child['id'], 'assistant', 'Nested shared answer')
        note = db.create_note(third['id'], 'Nested shared note', initial_citation={'source_kind':'message','node_id':child['id'],'message_id':msg['id'],'quote_text':'Nested shared answer'})
        for doc in (source,target,third):
            assert note['id'] in [n['id'] for n in db.get_document_full(doc['id'])['notes']]
        client.delete(f"/api/documents/{third['id']}")
        for doc in (source,target):
            assert note['id'] in [n['id'] for n in db.get_document_full(doc['id'])['notes']]
