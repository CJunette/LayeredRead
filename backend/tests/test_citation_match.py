from app.citation_match import compare, locate_numbered_reference


def test_identity_evidence_and_ambiguity():
    assert compare(expected_doi='https://doi.org/10.1234/ABC', candidate_doi='10.1234/abc')['status'] == 'match'
    assert compare(expected_doi='10.1234/abc', candidate_doi='10.1234/other')['status'] == 'mismatch'
    assert compare(expected_title='A Study of Sensing', candidate_title='A study of sensing')['status'] == 'probable_match'
    assert compare(expected_title='A Study of Sensing', candidate_title='A Study of Health Sensing')['status'] == 'uncertain'
    assert compare(expected_doi='10.1234/abc')['status'] == 'uncertain'


def test_reference_number_requires_unambiguous_bibliography():
    text = 'Body [1]\nReferences\n[1] A. Author. Example title.\n[2] B. Author. Another title.'
    assert locate_numbered_reference(text, '[1]') == 'A. Author. Example title.'
    assert locate_numbered_reference('Body [1]', '[1]') is None
    assert locate_numbered_reference(text, 'see [1]') == 'A. Author. Example title.'
    assert locate_numbered_reference(text, 'see [1] and [2]') is None


def test_reference_resolver_api_is_read_only(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app
    from app import database as db
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        doc = db.create_document('Paper', 'url', 'Body.\nReferences\n[1] A. Author. A title.\n[2] B. Author. Other title.')
        result = client.post(f"/api/documents/{doc['id']}/citations/resolve", json={'query':'[1]'})
        assert result.status_code == 200 and result.json()['reference'] == 'A. Author. A title.'
        assert client.post(f"/api/documents/{doc['id']}/citations/resolve", json={'query':'[9]'}).json()['reference'] is None
        assert len(db.list_documents()) == 1


def test_pdf_identification_is_read_only_and_reports_evidence():
    import pymupdf
    from app.citation_match import inspect_pdf
    with pymupdf.open() as document:
        document.new_page().insert_text((72,72), 'A Sample Research Paper')
        document.set_metadata({'title':'A Sample Research Paper'})
        result = inspect_pdf(document.tobytes())
    assert result['titles'][0] == {'value':'A Sample Research Paper', 'source':'pdf_metadata'}
    assert result['page_count'] == 1
    assert result['first_page_dois'] == []


def test_pdf_verification_does_not_create_a_document(tmp_path, monkeypatch):
    import pymupdf
    from fastapi.testclient import TestClient
    from app.main import app
    from app import database as db
    monkeypatch.setenv('READING_DB_PATH', str(tmp_path / 'test.db'))
    with TestClient(app, base_url='http://127.0.0.1:8000') as client:
        doc = db.create_document('Paper', 'url', 'References\n[1] A. Author. A Sample Research Paper. doi:10.1234/example')
        with pymupdf.open() as candidate:
            candidate.new_page().insert_text((72,72), 'A Sample Research Paper DOI: 10.1234/example')
            candidate.set_metadata({'title':'A Sample Research Paper'})
            data = candidate.tobytes()
        response = client.post(f"/api/documents/{doc['id']}/citations/verify-pdf", data={'citation':'[1]', 'expected_title':'A Sample Research Paper'}, files={'file':('paper.pdf',data,'application/pdf')})
        assert response.status_code == 200
        assert response.json()['comparison']['status'] == 'probable_match'
        assert len(db.list_documents()) == 1
