import html as html_lib
import json
import logging
import re
import uuid
from contextlib import asynccontextmanager
from typing import Any, Optional
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import database as db
from . import gdrive
from . import libraries
from . import storage
from . import providers
from . import citation_search
from . import citation_match
from .config import (
    DEFAULT_READING_PROMPT,
    DEFAULT_READING_PROMPT_EN,
    FRONTEND_DIST_DIR,
    PDF_DIR,
    WEBPAGE_DIR,
)
from .exporter import export_document_markdown, export_notes_markdown
from .gemini_client import (
    build_hierarchical_context,
    check_auth_status,
    resolve_effective_model,
    stream_gemini_response,
)
from .importer import (
    import_notes_into_document,
    parse_reading_markdown,
    restore_document_from_parsed,
)
from .ingestion import (
    ensure_cached_webpage,
    extract_pdf_text,
    fetch_proxied_image,
    ingest_raw_text,
    ingest_url,
    rewrite_webpage_images_for_proxy,
    save_uploaded_file,
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_db()
    libraries.init()
    storage.migrate()
    db._archive_enabled.add(str(db._active_db_path()))
    libraries.ensure_unfiled_library()
    yield


app = FastAPI(title="MultiLayer Paper Reading System", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def protect_library_api(request: Request, call_next):
    # The library API can access local files; reject cross-site browser requests.
    if request.url.path.startswith(("/api/libraries", "/api/providers")):
        from urllib.parse import urlsplit
        origin = request.headers.get("origin")
        host = (urlsplit("//" + request.headers.get("host", "")).hostname or "").lower()
        if host not in {"localhost", "127.0.0.1", "::1"}:
            return Response("Local host required", status_code=403)
        if origin and urlsplit(origin).netloc != request.headers.get("host"):
            return Response("Cross-origin request denied", status_code=403)
    return await call_next(request)


# ---------- Pydantic Schemas ----------


class SettingsUpdate(BaseModel):
    default_prompt: Optional[str] = None
    gemini_model: Optional[str] = None


class ProviderUpdate(BaseModel):
    provider: str
    base_url: str = ""
    model: str = ""
    api_key: Optional[str] = None
    clear_api_key: bool = False


class CitationLookupRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)


class CitationDocumentCheck(BaseModel):
    citation: str = Field(..., min_length=1, max_length=500)
    target_document_id: str
    expected_title: str = Field('', max_length=500)


class UrlIngestRequest(BaseModel):
    url: str = Field(..., min_length=3)


class RawTextIngestRequest(BaseModel):
    title: Optional[str] = ""
    content: str = Field(..., min_length=1)


class CreateNodeRequest(BaseModel):
    parent_id: str
    parent_message_id: Optional[str] = None
    source_kind: str = Field(..., pattern="^(message|pdf)$")
    quote_text: str = Field(..., min_length=1)
    quote_meta: Optional[dict[str, Any]] = None
    title: Optional[str] = None


class SharedCitationRequest(CreateNodeRequest):
    target_document_id: str


class SharedCitationsRequest(CreateNodeRequest):
    target_document_ids: list[str] = Field(..., min_length=1, max_length=20)


class UpdateNodeRequest(BaseModel):
    is_open: Optional[bool] = None
    title: Optional[str] = None


class ChatRequest(BaseModel):
    prompt: str = Field(..., min_length=1)


class CitationPayload(BaseModel):
    node_id: Optional[str] = None
    message_id: Optional[str] = None
    source_kind: str = Field(..., pattern="^(message|pdf)$")
    quote_text: str = Field(..., min_length=1)
    quote_meta: Optional[dict[str, Any]] = None


class CreateNoteRequest(BaseModel):
    title: Optional[str] = ""
    content: Optional[str] = ""
    initial_citation: Optional[CitationPayload] = None


class UpdateNoteRequest(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None


class GDriveConfigRequest(BaseModel):
    client_id: Optional[str] = None
    client_secret: Optional[str] = None
    folder_name: Optional[str] = None
    client_json: Optional[str] = None


class GDriveFolderCreateRequest(BaseModel):
    parent_path: Optional[str] = ""
    name: str = Field(..., min_length=1)


class GDriveExportRequest(BaseModel):
    mode: str = Field("reading", pattern="^(reading|notes)$")
    lang: str = "zh"
    folder_name: Optional[str] = None
    filename: Optional[str] = None


# ---------- System & Settings ----------


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/auth/status")
def auth_status(refresh: bool = False):
    selected = providers.public_config()
    if selected['provider'] == 'agy':
        return check_auth_status(force_refresh=refresh)
    return {'cli_installed': True, 'authenticated': bool(selected['has_api_key'] and selected['model']),
            'auth_method': 'api_key' if selected['has_api_key'] else 'none',
            'account': selected['provider'], 'available_models': [], 'login_command': '', 'error': None}


@app.get("/api/settings")
def get_settings():
    cfg = db.get_settings()
    effective = resolve_effective_model(cfg.get("gemini_model", "")) if providers.public_config()["provider"] == "agy" else cfg.get("gemini_model", "")
    if effective and effective != cfg.get("gemini_model", ""):
        cfg = db.update_settings(gemini_model=effective)
    return {
        **cfg,
        "default_prompt_zh": DEFAULT_READING_PROMPT,
        "default_prompt_en": DEFAULT_READING_PROMPT_EN,
    }


@app.put("/api/settings")
def put_settings(body: SettingsUpdate):
    return db.update_settings(default_prompt=body.default_prompt, gemini_model=body.gemini_model)


class ReadingContextUpdate(BaseModel):
    joint_reading: bool
    library_id: Optional[str] = None


class LibraryCreate(BaseModel):
    path: str
    name: str = ""
    create_directory: bool = False

class LibraryUpdate(BaseModel):
    joint: Optional[bool] = None
    overview: Optional[str] = None

class LibraryBatchAssignment(BaseModel):
    document_ids: list[str]

class LibraryAssignment(BaseModel):
    document_id: str
    add: bool = True

@app.get("/api/libraries")
def library_list():
    return libraries.list_libraries()

@app.post("/api/libraries")
def library_create(body: LibraryCreate):
    try:
        from pathlib import Path
        selected_path = Path(body.path).expanduser().resolve()
        library_root = storage.root().resolve()
        if selected_path == library_root or not selected_path.is_relative_to(library_root) or selected_path.is_relative_to(library_root / 'articles'):
            raise ValueError('阅读库必须位于 data/library 下的独立文件夹中')
        return libraries.create(body.path, body.name, body.create_directory)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

@app.get("/api/libraries/memberships")
def library_memberships():
    with db.get_conn() as conn:
        rows = conn.execute("""SELECT ld.document_id, l.id AS library_id, l.name
            FROM library_documents ld JOIN libraries l ON l.id=ld.library_id
            ORDER BY l.name, l.id""").fetchall()
        return {"memberships": [dict(row) for row in rows]}


@app.get("/api/libraries/unfiled")
def library_unfiled():
    return {"documents": libraries.unfiled_documents()}


@app.post("/api/libraries/default")
def library_default():
    from pathlib import Path
    root = storage.root().resolve()
    path = root / '默认阅读库'
    if path.is_symlink():
        raise HTTPException(status_code=400, detail="默认阅读库不能是符号链接")
    for library in libraries.list_libraries():
        if Path(library['path']) == path:
            return libraries.get(library['id'])
    try:
        return libraries.create(str(path), '', create_directory=not path.exists())
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/libraries/browse")
def browse_library_directory(path: str = ""):
    from pathlib import Path
    try:
        directory = Path(path).expanduser() if path else storage.root()
        if not directory.is_absolute():
            raise ValueError("请输入绝对路径")
        directory = directory.resolve(strict=True)
        library_root = storage.root().resolve()
        if not directory.is_relative_to(library_root) or directory.is_relative_to(library_root / 'articles'):
            raise ValueError('请在 data/library 文件夹内选择阅读库')
        if not directory.is_dir():
            raise ValueError("所选位置不是文件夹")
        entries = []
        for child in directory.iterdir():
            if child.name.startswith('.') or child.is_symlink() or (directory == library_root and child.name == 'articles'):
                continue
            if child.is_dir():
                entries.append({"name": child.name, "path": str(child), "kind": "folder"})
            elif child.is_file() and child.suffix.lower() in libraries.EXTENSIONS:
                entries.append({"name": child.name, "path": str(child), "kind": "file"})
        entries.sort(key=lambda x: (x['kind'] != 'folder', x['name'].casefold()))
        return {"path": str(directory), "parent": str(directory.parent) if directory != library_root else None, "entries": entries}
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/libraries/{ident}")
def library_get(ident: str):
    try:
        return libraries.get(ident)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

@app.patch("/api/libraries/{ident}")
def library_update(ident: str, body: LibraryUpdate):
    try:
        return libraries.update(ident, body.joint, body.overview)
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

@app.post("/api/libraries/{ident}/sync")
def library_sync(ident: str):
    try:
        return libraries.sync(ident)
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

@app.post("/api/libraries/{ident}/documents")
def library_assign(ident: str, body: LibraryAssignment):
    try:
        return libraries.assign(ident, body.document_id, body.add)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

@app.post("/api/libraries/{ident}/documents/batch")
def library_assign_many(ident: str, body: LibraryBatchAssignment):
    try:
        return libraries.assign_many(ident, body.document_ids)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

@app.post("/api/libraries/{ident}/generate-overview")
async def library_generate(ident: str):
    try:
        lib = libraries.get(ident)
        excerpts = []
        for item in lib['documents'][:30]:
            doc = db.get_document_row(item['id'])
            if doc:
                excerpts.append(f"标题：{doc['title']}\n{doc['extracted_text'][:2500]}")
        prompt = '请根据以下阅读材料生成中文 Markdown 阅读库统筹文档，概括主题、文献关系、研究问题和待探索问题；只依据提供的材料，明确不确定性。直接输出文档。\n' + "\n\n".join(excerpts)
        prompt = prompt.encode("utf-8")[:100000].decode("utf-8", errors="ignore")
        chunks = [part async for part in providers.stream_response(prompt, agy_model=db.get_settings().get('gemini_model', ''))]
        return {'overview': ''.join(chunks)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/providers")
def get_provider(provider: Optional[str] = None):
    try:
        return providers.public_config(provider)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/providers")
def put_provider(body: ProviderUpdate):
    try:
        return providers.update(body.provider, body.base_url, body.model, body.api_key, body.clear_api_key)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/citations/resolve")
def resolve_citation_reference(doc_id: str, body: CitationLookupRequest):
    doc = db.get_document_row(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")
    reference = citation_match.locate_numbered_reference(doc.get('extracted_text', ''), body.query)
    return {"reference": reference}


@app.post("/api/documents/{doc_id}/citations/verify-pdf")
async def verify_citation_pdf(doc_id: str, citation: str = Form(..., max_length=500), expected_title: str = Form("", max_length=500), file: UploadFile = File(...)):
    doc = db.get_document_row(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")
    data = await file.read(20 * 1024 * 1024 + 1)
    if len(data) > 20 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="用于核对的 PDF 超过 20 MB")
    try:
        clues = citation_match.inspect_pdf(data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    reference = citation_match.locate_numbered_reference(doc.get('extracted_text', ''), citation) or citation
    expected_doi = citation_match.normalize_doi(reference) or ''
    titles = clues['titles']
    # A DOI appearing on the first page may itself be a reference, not the PDF's identifier.
    doi_clues = clues['first_page_dois']
    if expected_doi and expected_doi in doi_clues:
        comparison = {'status': 'probable_match', 'evidence': 'first_page_doi', 'expected': expected_doi, 'candidate': expected_doi}
    elif expected_doi and len(doi_clues) == 1:
        comparison = {'status': 'mismatch', 'evidence': 'first_page_doi_unverified', 'expected': expected_doi, 'candidate': doi_clues[0]}
    else:
        comparison = citation_match.compare(expected_title=expected_title, candidate_title=titles[0]['value'] if titles else '')
    if comparison['status'] == 'uncertain' and titles:
        candidate_title = citation_match.normalize_title(titles[0]['value'])
        if len(candidate_title) >= 12 and candidate_title in citation_match.normalize_title(reference):
            comparison = {'status':'probable_match', 'evidence':'reference_title', 'expected':reference, 'candidate':titles[0]['value']}
    return {'reference': reference, 'candidate': clues, 'comparison': comparison}


@app.post("/api/documents/{doc_id}/citations/verify-document")
def verify_citation_document(doc_id: str, body: CitationDocumentCheck):
    source = db.get_document_row(doc_id)
    candidate = db.get_document_row(body.target_document_id)
    if not source or not candidate:
        raise HTTPException(status_code=404, detail='论文不存在')
    reference = citation_match.locate_numbered_reference(source.get('extracted_text',''), body.citation) or body.citation
    expected_doi = citation_match.normalize_doi(reference) or ''
    url = candidate.get('source_url') or ''
    candidate_doi = citation_match.normalize_doi(url) if url.startswith(('https://doi.org/', 'http://doi.org/', 'https://dx.doi.org/')) else None
    title = candidate['title']
    result = citation_match.compare(expected_doi=expected_doi, candidate_doi=candidate_doi or '', expected_title=body.expected_title, candidate_title=title)
    if result['status'] == 'uncertain' and expected_doi and not candidate_doi:
        first_page = (candidate.get('extracted_text') or '').split('--- Page 2 ---')[0][:12000]
        clues = list(dict.fromkeys(filter(None, (citation_match.normalize_doi(m.group()) for m in citation_match.DOI.finditer(first_page)))))
        if expected_doi in clues:
            result = {'status':'probable_match', 'evidence':'first_page_doi', 'expected':expected_doi, 'candidate':expected_doi}
        elif len(clues) == 1:
            result = {'status':'mismatch', 'evidence':'first_page_doi_unverified', 'expected':expected_doi, 'candidate':clues[0]}
    if result['status'] == 'uncertain' and citation_match.normalize_title(title) and len(citation_match.normalize_title(title)) >= 12 and citation_match.normalize_title(title) in citation_match.normalize_title(reference):
        result = {'status':'probable_match', 'evidence':'reference_title', 'expected':reference, 'candidate':title}
    extracted = (candidate.get('extracted_text') or '').strip()
    source_text_available = bool(extracted) and not extracted.startswith(('(未能从', '(该网页未能'))
    return {'reference':reference, 'candidate_title':title, 'candidate_url':url, 'source_text_available':source_text_available, 'comparison':result}


@app.post("/api/citations/search")
async def search_citation(body: CitationLookupRequest):
    try:
        return {"results": await citation_search.search(body.query)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.warning("Citation metadata lookup failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="引用检索暂时不可用，请手动提供论文标题或链接") from exc


# ---------- Documents ----------


@app.get("/api/documents")
def list_documents():
    return {"documents": db.list_documents()}


@app.post("/api/documents/upload")
async def upload_pdf(file: UploadFile = File(...)):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="上传的文件为空")

    try:
        ingested = save_uploaded_file(content, file.filename or "document.pdf")
    except Exception as exc:
        logger.exception("Failed to parse uploaded file: %s", file.filename)
        raise HTTPException(status_code=400, detail=f"解析文件失败：{exc}") from exc

    doc = db.create_document(
        doc_id=ingested["doc_id"],
        title=ingested["title"],
        source_type=ingested["source_type"],
        extracted_text=ingested["extracted_text"],
        source_url=ingested["source_url"],
        pdf_filename=ingested["pdf_filename"],
        html_content=ingested["html_content"],
        page_count=ingested["page_count"],
    )
    return doc


@app.post("/api/documents/url")
async def create_from_url(body: UrlIngestRequest):
    try:
        ingested = await ingest_url(body.url)
    except Exception as exc:
        logger.exception("Failed to ingest URL: %s", body.url)
        raise HTTPException(status_code=400, detail=f"抓取网址失败：{exc}") from exc

    doc = db.create_document(
        doc_id=ingested["doc_id"],
        title=ingested["title"],
        source_type=ingested["source_type"],
        extracted_text=ingested["extracted_text"],
        source_url=ingested["source_url"],
        pdf_filename=ingested["pdf_filename"],
        html_content=ingested["html_content"],
        page_count=ingested["page_count"],
    )
    return doc


@app.post("/api/documents/text")
async def create_from_text(body: RawTextIngestRequest):
    try:
        ingested = ingest_raw_text(body.content, title=body.title or "")
    except Exception as exc:
        logger.exception("Failed to ingest raw text")
        raise HTTPException(status_code=400, detail=f"导入内容失败：{exc}") from exc

    doc = db.create_document(
        doc_id=ingested["doc_id"],
        title=ingested["title"],
        source_type=ingested["source_type"],
        extracted_text=ingested["extracted_text"],
        source_url=ingested["source_url"],
        pdf_filename=ingested["pdf_filename"],
        html_content=ingested["html_content"],
        page_count=ingested["page_count"],
    )
    return doc


@app.post("/api/documents/import-markdown")
async def import_from_markdown(
    reading_md: UploadFile = File(...),
    notes_md: Optional[UploadFile] = File(None),
    pdf_file: Optional[UploadFile] = File(None),
    refetch_source: bool = Form(True),
):
    raw_reading = (await reading_md.read()).decode("utf-8", errors="replace")
    if not raw_reading.strip():
        raise HTTPException(status_code=400, detail="上传的 Markdown 文件内容为空")
    try:
        parsed = parse_reading_markdown(raw_reading)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    raw_notes: str | None = None
    if notes_md is not None:
        raw_notes = (await notes_md.read()).decode("utf-8", errors="replace").strip() or None

    doc_id = str(uuid.uuid4())
    extracted_text = ""
    html_content: str | None = None
    pdf_filename: str | None = None
    page_count: int | None = None

    if pdf_file is not None:
        pdf_bytes = await pdf_file.read()
        if pdf_bytes:
            pdf_filename = f"{doc_id}.pdf"
            pdf_path = PDF_DIR / pdf_filename
            pdf_path.write_bytes(pdf_bytes)
            extracted_text, page_count, _guessed = extract_pdf_text(pdf_path)
    elif refetch_source and parsed.get("source_url"):
        try:
            ingested = await ingest_url(parsed["source_url"])
            doc_id = ingested["doc_id"]
            extracted_text = ingested["extracted_text"]
            html_content = ingested["html_content"]
            pdf_filename = ingested["pdf_filename"]
            page_count = ingested["page_count"]
        except Exception as exc:
            logger.warning("Refetching source URL during MD restore failed (%s): %s", parsed["source_url"], exc)

    try:
        restored = restore_document_from_parsed(
            parsed=parsed,
            doc_id=doc_id,
            extracted_text=extracted_text,
            html_content=html_content,
            pdf_filename=pdf_filename,
            page_count=page_count,
            notes_md=raw_notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return restored


@app.post("/api/documents/{doc_id}/import-notes-markdown")
async def import_notes_markdown_endpoint(doc_id: str, notes_md: UploadFile = File(...)):
    raw_notes = (await notes_md.read()).decode("utf-8", errors="replace")
    if not raw_notes.strip():
        raise HTTPException(status_code=400, detail="上传的标注笔记 Markdown 为空")
    try:
        import_notes_into_document(doc_id, raw_notes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    doc = db.get_document_full(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")
    return doc


@app.post("/api/documents/{doc_id}/attach-pdf")
async def attach_pdf_endpoint(doc_id: str, file: UploadFile = File(...)):
    row = db.get_document_row(doc_id)
    if not row:
        raise HTTPException(status_code=404, detail="文档不存在")
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="上传的 PDF 文件为空")
    pdf_filename = f"{doc_id}.pdf"
    pdf_path = PDF_DIR / pdf_filename
    pdf_path.write_bytes(content)
    extracted_text, page_count, _guessed = extract_pdf_text(pdf_path)
    updated = db.attach_pdf_to_document(
        doc_id=doc_id,
        pdf_filename=pdf_filename,
        extracted_text=extracted_text or "(未能从该 PDF 中提取到可选中文本，可能为扫描版 PDF)",
        page_count=page_count,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="文档不存在")
    return updated


@app.patch("/api/documents/{doc_id}/reading-context")
def set_reading_context(doc_id: str, body: ReadingContextUpdate):
    with db.get_conn() as conn:
        if not conn.execute('SELECT 1 FROM documents WHERE id=?', (doc_id,)).fetchone():
            raise HTTPException(status_code=404, detail='文档不存在')
        if body.library_id:
            system = conn.execute("SELECT value FROM settings WHERE key='system_unfiled_library_id'").fetchone()
            if (system and system['value'] == body.library_id) or not conn.execute('SELECT 1 FROM libraries WHERE id=?', (body.library_id,)).fetchone():
                raise HTTPException(status_code=400, detail='目标阅读库不存在或无法手动归类')
            conn.execute('INSERT OR IGNORE INTO library_documents(library_id,document_id) VALUES (?,?)', (body.library_id, doc_id))
        conn.execute('UPDATE documents SET joint_reading=? WHERE id=?', (int(body.joint_reading), doc_id))
    return db.get_document_full(doc_id)


@app.get("/api/documents/{doc_id}")
def get_document(doc_id: str):
    doc = db.get_document_full(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")
    return doc


@app.delete("/api/documents/{doc_id}")
def remove_document(doc_id: str):
    pdf_filename = db.delete_document(doc_id)
    if pdf_filename is None:
        # Check if it wasn't found at all vs had no PDF
        if db.get_document_row(doc_id) is None:
            pass
    if pdf_filename:
        pdf_path = PDF_DIR / pdf_filename
        pdf_path.unlink(missing_ok=True)
    (WEBPAGE_DIR / f"{doc_id}.html").unlink(missing_ok=True)
    return {"deleted": True, "id": doc_id}


@app.get("/api/image-proxy")
async def image_proxy_endpoint(url: str, referer: str = ""):
    try:
        data, content_type = await fetch_proxied_image(url=url, referer=referer)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.warning("Image proxy unexpected failure (%s): %s", url, exc)
        raise HTTPException(status_code=502, detail="加载图片失败") from exc
    return Response(
        content=data,
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/api/documents/{doc_id}/webpage")
async def get_document_webpage(doc_id: str, request: Request):
    doc = db.get_document_row(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")
    try:
        html_path = await ensure_cached_webpage(doc_id, doc.get("source_url"))
    except Exception as exc:
        logger.warning("Failed to fetch webpage for iframe preview (%s): %s", doc_id, exc)
        raise HTTPException(status_code=502, detail=f"加载原网页失败：{exc}") from exc
    if not html_path or not html_path.exists():
        raise HTTPException(status_code=404, detail="该文档没有可渲染的原始 HTML 页面")
    raw_html = html_path.read_text(encoding="utf-8")
    proxy_base = str(request.base_url).rstrip("/")
    rewritten = rewrite_webpage_images_for_proxy(raw_html, doc.get("source_url"), proxy_base)
    return HTMLResponse(content=rewritten)


@app.get("/api/documents/{doc_id}/pdf")
def get_document_pdf(doc_id: str):
    doc = db.get_document_row(doc_id)
    if not doc or not doc.get("pdf_filename"):
        raise HTTPException(status_code=404, detail="该文档没有关联的 PDF 文件")
    pdf_path = PDF_DIR / doc["pdf_filename"]
    if not pdf_path.exists():
        raise HTTPException(status_code=404, detail="PDF 文件在磁盘上不存在")
    return FileResponse(path=str(pdf_path), media_type="application/pdf", filename=f"{doc['title']}.pdf")


@app.get("/api/documents/{doc_id}/export.md")
def export_markdown(doc_id: str, lang: str = "zh"):
    doc = db.get_document_full(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")
    norm_lang = "en" if lang.lower().startswith("en") else "zh"
    md_text = export_document_markdown(doc, lang=norm_lang)
    safe_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", doc["title"]).strip()[:80] or "reading-notes"
    suffix = "layered-notes.md" if norm_lang == "en" else "分层阅读笔记.md"
    filename = f"{safe_title}-{suffix}"
    encoded = quote(filename)
    return Response(
        content=md_text.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


@app.get("/api/documents/{doc_id}/notes/export.md")
def export_notes_md(doc_id: str, lang: str = "zh"):
    doc = db.get_document_full(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")
    norm_lang = "en" if lang.lower().startswith("en") else "zh"
    md_text = export_notes_markdown(doc, lang=norm_lang)
    safe_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", doc["title"]).strip()[:80] or "annotated-notes"
    suffix = "annotated-notes.md" if norm_lang == "en" else "标注笔记.md"
    filename = f"{safe_title}-{suffix}"
    encoded = quote(filename)
    return Response(
        content=md_text.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


# ---------- Tree Nodes & Streaming Chat ----------


@app.post("/api/documents/{doc_id}/nodes")
def create_node(doc_id: str, body: CreateNodeRequest):
    short_title = (body.title or "").strip()
    if not short_title:
        cleaned = " ".join(body.quote_text.split())
        short_title = (cleaned[:32] + "…") if len(cleaned) > 32 else cleaned
    try:
        node = db.create_branch_node(
            document_id=doc_id,
            parent_id=body.parent_id,
            source_kind=body.source_kind,
            quote_text=body.quote_text,
            title=short_title,
            parent_message_id=body.parent_message_id,
            quote_meta=body.quote_meta,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return node


@app.post("/api/documents/{doc_id}/shared-citation")
def create_shared_citation(doc_id: str, body: SharedCitationRequest):
    try:
        return db.create_shared_citation_branch(doc_id, body.target_document_id, body.parent_id, body.source_kind, body.quote_text, body.title or '引用论文追问', body.parent_message_id, body.quote_meta)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/documents/{doc_id}/shared-citations")
def create_shared_citations(doc_id: str, body: SharedCitationsRequest):
    try:
        nodes = db.create_shared_citation_branches(doc_id, [{'id':target_id} for target_id in body.target_document_ids], body.parent_id, body.source_kind, body.quote_text, body.title or '引用论文追问', body.parent_message_id, body.quote_meta)
        return {"nodes":nodes}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/nodes/{node_id}")
def patch_node(node_id: str, body: UpdateNodeRequest):
    node = db.update_node(node_id, is_open=body.is_open, title=body.title)
    if not node:
        raise HTTPException(status_code=404, detail="节点不存在")
    return node


@app.delete("/api/nodes/{node_id}")
def remove_node(node_id: str):
    try:
        deleted = db.delete_node(node_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail="节点不存在")
    return {"deleted": True, "id": node_id}


def _reading_context(doc_id: str, node_id: str, prompt: str) -> str:
    return "\n".join(part for part in (libraries.context(doc_id, prompt), db.shared_citation_context(node_id)) if part)


def _sse(event_type: str, payload: dict[str, Any]) -> str:
    data = {"type": event_type, **payload}
    return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.post("/api/nodes/{node_id}/chat/stream")
async def stream_chat(node_id: str, body: ChatRequest):
    try:
        doc, ancestor_chain = db.get_node_with_ancestors(node_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    settings = db.get_settings()
    model = settings.get("gemini_model", "")
    # Build context BEFORE inserting new user message so it appears cleanly in <current_user_question>
    full_payload = build_hierarchical_context(doc, ancestor_chain, body.prompt, _reading_context(doc["id"], node_id, body.prompt))

    # Save user message immediately
    user_msg = db.add_message(node_id, "user", body.prompt.strip())

    # If this is the first question in a branch node and title was just the quote excerpt, refine title from question
    current_node = ancestor_chain[-1]
    if current_node["depth"] > 0 and len(current_node.get("messages", [])) == 0 and ' · ' not in current_node.get("title", ""):
        q_clean = " ".join(body.prompt.strip().split())
        if q_clean:
            new_title = (q_clean[:34] + "…") if len(q_clean) > 34 else q_clean
            db.update_node(node_id, title=new_title)

    async def event_generator():
        yield _sse("user_message", {"message": user_msg})
        chunks: list[str] = []
        try:
            async for delta in providers.stream_response(full_payload, agy_model=model):
                chunks.append(delta)
                yield _sse("delta", {"text": delta})

            final_text = "".join(chunks).strip()
            assistant_msg = db.add_message(node_id, "assistant", final_text)
            yield _sse("done", {"message": assistant_msg})
        except Exception as exc:
            yield _sse("error", {"message": str(exc)})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/nodes/{node_id}/messages/{message_id}/edit/stream")
async def edit_message_and_regenerate(node_id: str, message_id: str, body: ChatRequest):
    try:
        remaining_messages, updated_title = db.edit_user_message_and_truncate(node_id, message_id, body.prompt)
        doc, ancestor_chain = db.get_node_with_ancestors(node_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Exclude the edited user message itself from prior history so it appears cleanly once in <current_user_question>
    if ancestor_chain and ancestor_chain[-1]["messages"]:
        ancestor_chain[-1]["messages"] = [
            m for m in ancestor_chain[-1]["messages"] if m["id"] != message_id
        ]

    settings = db.get_settings()
    model = settings.get("gemini_model", "")
    full_payload = build_hierarchical_context(doc, ancestor_chain, body.prompt, _reading_context(doc["id"], node_id, body.prompt))

    async def event_generator():
        yield _sse("edited_messages", {"messages": remaining_messages, "title": updated_title})
        chunks: list[str] = []
        try:
            async for delta in providers.stream_response(full_payload, agy_model=model):
                chunks.append(delta)
                yield _sse("delta", {"text": delta})

            final_text = "".join(chunks).strip()
            assistant_msg = db.add_message(node_id, "assistant", final_text)
            yield _sse("done", {"message": assistant_msg})
        except Exception as exc:
            yield _sse("error", {"message": str(exc)})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ---------- Annotated Notes & Citations ----------


@app.post("/api/documents/{doc_id}/notes")
def create_note_endpoint(doc_id: str, body: CreateNoteRequest):
    title = (body.title or "").strip()
    if not title and body.initial_citation:
        cleaned = " ".join(body.initial_citation.quote_text.split())
        title = (cleaned[:26] + "…") if len(cleaned) > 26 else cleaned
    try:
        note = db.create_note(
            document_id=doc_id,
            title=title or "未命名笔记",
            content=body.content or "",
            initial_citation=body.initial_citation.model_dump() if body.initial_citation else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return note


@app.patch("/api/notes/{note_id}")
def update_note_endpoint(note_id: str, body: UpdateNoteRequest):
    note = db.update_note(note_id, title=body.title, content=body.content)
    if not note:
        raise HTTPException(status_code=404, detail="笔记不存在")
    return note


@app.delete("/api/notes/{note_id}")
def delete_note_endpoint(note_id: str):
    if not db.delete_note(note_id):
        raise HTTPException(status_code=404, detail="笔记不存在")
    return {"deleted": True, "id": note_id}


@app.post("/api/notes/{note_id}/citations")
def add_citation_endpoint(note_id: str, body: CitationPayload):
    try:
        note = db.add_citation_to_note(
            note_id=note_id,
            source_kind=body.source_kind,
            quote_text=body.quote_text,
            node_id=body.node_id,
            message_id=body.message_id,
            quote_meta=body.quote_meta,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not note:
        raise HTTPException(status_code=404, detail="笔记不存在")
    return note


@app.delete("/api/citations/{citation_id}")
def delete_citation_endpoint(citation_id: str):
    note = db.delete_citation(citation_id)
    if not note:
        raise HTTPException(status_code=404, detail="引用不存在")
    return note


# ---------- Google Drive OAuth & Cloud Export ----------


def _gdrive_redirect_uri(request: Request) -> str:
    base = str(request.base_url).rstrip("/")
    return f"{base}/api/gdrive/callback"


@app.get("/api/gdrive/status")
def gdrive_status_endpoint(request: Request):
    return gdrive.get_gdrive_status(redirect_uri=_gdrive_redirect_uri(request))


@app.put("/api/gdrive/config")
def gdrive_config_endpoint(request: Request, body: GDriveConfigRequest):
    try:
        gdrive.save_client_config(
            client_id=body.client_id,
            client_secret=body.client_secret,
            folder_name=body.folder_name,
            client_json=body.client_json,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return gdrive.get_gdrive_status(redirect_uri=_gdrive_redirect_uri(request))


@app.post("/api/gdrive/disconnect")
def gdrive_disconnect_endpoint(request: Request):
    gdrive.disconnect_gdrive()
    return gdrive.get_gdrive_status(redirect_uri=_gdrive_redirect_uri(request))


@app.post("/api/gdrive/instant-login/start")
async def gdrive_instant_login_start():
    try:
        return await gdrive.start_instant_google_login()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/gdrive/instant-login/status/{session_id}")
def gdrive_instant_login_status(session_id: str):
    return gdrive.get_instant_login_state(session_id)


@app.get("/api/gdrive/folders")
async def gdrive_list_folders_endpoint(path: str = ""):
    try:
        return await gdrive.list_gdrive_folders(path=path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to list Google Drive folders")
        raise HTTPException(status_code=500, detail=f"读取 Google Drive 目录失败：{exc}") from exc


@app.post("/api/gdrive/folders")
async def gdrive_create_folder_endpoint(body: GDriveFolderCreateRequest):
    try:
        return await gdrive.create_gdrive_folder(parent_path=body.parent_path or "", name=body.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to create Google Drive folder")
        raise HTTPException(status_code=500, detail=f"创建文件夹失败：{exc}") from exc


@app.get("/api/gdrive/login")
def gdrive_login_endpoint(request: Request):
    try:
        auth_url = gdrive.build_authorize_url(redirect_uri=_gdrive_redirect_uri(request))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return RedirectResponse(url=auth_url)


@app.get("/api/gdrive/callback")
async def gdrive_callback_endpoint(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
):
    payload: dict[str, Any]
    if error:
        payload = {"type": "layeredread_gdrive_auth", "ok": False, "error": f"Google 授权已取消或失败：{error}"}
    elif not code or not state:
        payload = {"type": "layeredread_gdrive_auth", "ok": False, "error": "缺少回调参数 code 或 state"}
    else:
        try:
            res = await gdrive.handle_oauth_callback(code=code, state=state)
            payload = {
                "type": "layeredread_gdrive_auth",
                "ok": True,
                "account_email": res.get("account_email"),
                "folder_name": res.get("folder_name"),
            }
        except Exception as exc:
            logger.exception("Google Drive OAuth callback error")
            payload = {"type": "layeredread_gdrive_auth", "ok": False, "error": str(exc)}

    title_text = "Google Drive 已连接" if payload["ok"] else "Google Drive 授权失败"
    body_msg = (
        f"已连接账号：{html_lib.escape(str(payload.get('account_email') or ''))}，窗口即将自动关闭..."
        if payload["ok"]
        else html_lib.escape(str(payload.get("error") or "未知错误"))
    )
    payload_js = json.dumps(payload, ensure_ascii=False)
    html_page = f"""<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>{title_text}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #0f172a; }}
  .card {{ background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px 28px; max-width: 420px; text-align: center; box-shadow: 0 10px 30px rgba(15,23,42,0.08); }}
  h3 {{ margin: 0 0 8px; font-size: 16px; color: {'#047857' if payload['ok'] else '#b91c1c'}; }}
  p {{ margin: 0; font-size: 13px; color: #475569; line-height: 1.6; }}
</style></head>
<body>
  <div class="card">
    <h3>{title_text}</h3>
    <p>{body_msg}</p>
  </div>
  <script>
    try {{
      if (window.opener) {{
        window.opener.postMessage({payload_js}, window.location.origin);
      }}
    }} catch (e) {{}}
    setTimeout(function() {{ window.close(); }}, {900 if payload['ok'] else 2600});
  </script>
</body>
</html>"""
    return HTMLResponse(content=html_page)


@app.post("/api/documents/{doc_id}/export/gdrive")
async def export_to_gdrive_endpoint(doc_id: str, body: GDriveExportRequest):
    doc = db.get_document_full(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="文档不存在")

    norm_lang = "en" if body.lang.lower().startswith("en") else "zh"
    safe_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", doc["title"]).strip()[:80] or "layeredread"
    if body.mode == "notes":
        md_text = export_notes_markdown(doc, lang=norm_lang)
        suffix = "annotated-notes.md" if norm_lang == "en" else "标注笔记.md"
    else:
        md_text = export_document_markdown(doc, lang=norm_lang)
        suffix = "layered-notes.md" if norm_lang == "en" else "分层阅读笔记.md"

    custom_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", (body.filename or "").strip()).strip()
    if custom_name:
        if not custom_name.lower().endswith(".md"):
            custom_name = f"{custom_name}.md"
        filename = custom_name
    else:
        filename = f"{safe_title}-{suffix}"
    try:
        result = await gdrive.upload_markdown_to_gdrive(
            filename=filename,
            markdown_content=md_text,
            folder_name=body.folder_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Google Drive upload failed")
        raise HTTPException(status_code=500, detail=f"上传到 Google Drive 失败：{exc}") from exc
    return result


# ---------- Static Frontend Hosting ----------

if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        candidate = FRONTEND_DIST_DIR / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST_DIR / "index.html"))
