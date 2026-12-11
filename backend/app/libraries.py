"""Local reading libraries and bounded, source-labelled retrieval."""
import hashlib
import re
import uuid
from pathlib import Path

from . import storage

from . import database as db
from .ingestion import save_uploaded_file

OVERVIEW = '.layeredread-overview.md'
EXTENSIONS = {'.pdf', '.md', '.txt', '.html', '.htm'}


def init():
    with db.get_conn() as c:
        c.executescript('''CREATE TABLE IF NOT EXISTS libraries (
            id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
            joint INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS library_documents (
            library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            relative_path TEXT, digest TEXT,
            PRIMARY KEY(library_id, document_id), UNIQUE(library_id, relative_path));''')


def list_libraries():
    with db.get_conn() as c:
        return [dict(r) for r in c.execute("SELECT *, (SELECT count(*) FROM library_documents d WHERE d.library_id=l.id) AS document_count, l.id = COALESCE((SELECT value FROM settings WHERE key='system_unfiled_library_id'), '') AS system_unfiled FROM libraries l ORDER BY system_unfiled DESC, name")]


def unfiled_documents():
    with db.get_conn() as c:
        rows = c.execute("""SELECT d.id,d.title,d.source_type,d.source_url,d.pdf_filename,d.page_count,
            d.created_at,d.updated_at,
            (SELECT COUNT(*) FROM nodes n WHERE n.document_id=d.id AND n.depth>0) AS branch_count
            FROM documents d WHERE NOT EXISTS
            (SELECT 1 FROM library_documents ld WHERE ld.document_id=d.id AND ld.library_id != COALESCE((SELECT value FROM settings WHERE key='system_unfiled_library_id'), ''))
            ORDER BY d.updated_at DESC""").fetchall()
        return [dict(row) for row in rows]


def ensure_unfiled_library():
    """Create and maintain the system library for documents with no other membership."""
    root = storage.root()
    root.mkdir(parents=True, exist_ok=True)
    with db.get_conn() as c:
        setting = c.execute("SELECT value FROM settings WHERE key='system_unfiled_library_id'").fetchone()
        system_id = setting['value'] if setting else None
        if system_id and not c.execute('SELECT 1 FROM libraries WHERE id=?', (system_id,)).fetchone():
            system_id = None
        if not system_id:
            path = root / '未归档阅读'
            if path.is_symlink() or (path.exists() and not path.is_dir()) or c.execute('SELECT 1 FROM libraries WHERE path=?', (str(path.resolve()),)).fetchone():
                path = root / '未归档阅读 (系统)'
                if path.is_symlink() or (path.exists() and not path.is_dir()) or c.execute('SELECT 1 FROM libraries WHERE path=?', (str(path.resolve()),)).fetchone():
                    raise ValueError('系统未归档阅读库路径被占用，请检查 data/library')
            path.mkdir(exist_ok=True)
            system_id = str(uuid.uuid4())
            c.execute('INSERT INTO libraries VALUES (?,?,?,0)', (system_id, str(path.resolve()), '未归档阅读'))
            c.execute("INSERT INTO settings(key,value) VALUES ('system_unfiled_library_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (system_id,))
        c.executescript("""
          CREATE TRIGGER IF NOT EXISTS unfiled_document_insert AFTER INSERT ON documents
          BEGIN INSERT OR IGNORE INTO library_documents(library_id,document_id)
            SELECT value, NEW.id FROM settings WHERE key='system_unfiled_library_id'; END;
          CREATE TRIGGER IF NOT EXISTS unfiled_real_library_insert AFTER INSERT ON library_documents
          WHEN NEW.library_id != (SELECT value FROM settings WHERE key='system_unfiled_library_id')
          BEGIN DELETE FROM library_documents WHERE document_id=NEW.document_id
            AND library_id=(SELECT value FROM settings WHERE key='system_unfiled_library_id'); END;
          CREATE TRIGGER IF NOT EXISTS unfiled_real_library_delete AFTER DELETE ON library_documents
          WHEN OLD.library_id != (SELECT value FROM settings WHERE key='system_unfiled_library_id')
            AND EXISTS (SELECT 1 FROM documents WHERE id=OLD.document_id)
            AND NOT EXISTS (SELECT 1 FROM library_documents WHERE document_id=OLD.document_id
              AND library_id != (SELECT value FROM settings WHERE key='system_unfiled_library_id'))
          BEGIN INSERT OR IGNORE INTO library_documents(library_id,document_id)
            SELECT value, OLD.document_id FROM settings WHERE key='system_unfiled_library_id'; END;
        """)
        c.execute("DELETE FROM library_documents WHERE library_id=? AND EXISTS (SELECT 1 FROM library_documents other WHERE other.document_id=library_documents.document_id AND other.library_id!=?)", (system_id,system_id))
        c.execute("INSERT OR IGNORE INTO library_documents(library_id,document_id) SELECT ?,d.id FROM documents d WHERE NOT EXISTS (SELECT 1 FROM library_documents x WHERE x.document_id=d.id AND x.library_id!=?)", (system_id,system_id))


def reject_system_library(ident):
    with db.get_conn() as c:
        row = c.execute("SELECT value FROM settings WHERE key='system_unfiled_library_id'").fetchone()
        if row and row['value'] == ident:
            raise ValueError('未归档阅读由系统自动管理，请将文章加入其他阅读库')


def get(library_id):
    with db.get_conn() as c:
        row = c.execute('SELECT * FROM libraries WHERE id=?', (library_id,)).fetchone()
        if not row:
            raise ValueError('阅读库不存在')
        result = dict(row)
        system = c.execute("SELECT value FROM settings WHERE key='system_unfiled_library_id'").fetchone()
        result['system_unfiled'] = bool(system and system['value'] == library_id)
        result['documents'] = [dict(r) for r in c.execute('SELECT d.id,d.title,ld.relative_path FROM library_documents ld JOIN documents d ON d.id=ld.document_id WHERE ld.library_id=? ORDER BY d.title', (library_id,))]
    path = Path(result['path']) / OVERVIEW
    result['overview'] = path.read_text(encoding='utf-8') if path.is_file() else ''
    return result


def create(path, name, create_directory=False):
    p = Path(path).expanduser()
    if not p.is_absolute():
        raise ValueError('请输入绝对路径')
    p = p.resolve()
    if create_directory:
        if p.exists():
            raise ValueError('目标已存在；请使用已有文件夹选项')
        if not p.parent.is_dir():
            raise ValueError('上级目录不存在')
        p.mkdir()
    elif not p.is_dir():
        raise ValueError('目录不存在，请选择创建新文件夹或输入已有文件夹路径')
    with db.get_conn() as c:
        ident = str(uuid.uuid4())
        c.execute('INSERT INTO libraries VALUES (?,?,?,0)', (ident, str(p), name.strip() or p.name))
    return get(ident)


def update(ident, joint=None, overview=None):
    library = get(ident)
    if joint is not None:
        raise ValueError('联合阅读已改为按文章设置，请在阅读页面切换')
    if overview is not None:
        (Path(library['path']) / OVERVIEW).write_text(overview, encoding='utf-8')
    return get(ident)


def sync(ident):
    reject_system_library(ident)
    library = get(ident)
    root = Path(library['path'])
    if not root.is_dir():
        raise ValueError('阅读库目录不可用')
    with db.get_conn() as c:
        known = {r['relative_path']: dict(r) for r in c.execute('SELECT * FROM library_documents WHERE library_id=? AND relative_path IS NOT NULL', (ident,))}
    paths = {p.relative_to(root).as_posix(): p for p in root.iterdir() if p.is_file() and not p.is_symlink() and p.suffix.lower() in EXTENSIONS and p.name != OVERVIEW}
    errors = []
    for relative, path in sorted(paths.items()):
        try:
            data = path.read_bytes()
            digest = hashlib.sha256(data).hexdigest()
            old = known.get(relative)
            if old and old['digest'] == digest:
                continue
            # Preserve a document's annotations when a file is renamed within the folder.
            if not old:
                matches = [v for k, v in known.items() if k not in paths and v['digest'] == digest]
                if len(matches) == 1:
                    with db.get_conn() as c:
                        c.execute('UPDATE library_documents SET relative_path=? WHERE library_id=? AND document_id=?', (relative, ident, matches[0]['document_id']))
                    known.pop(matches[0]['relative_path'])
                    continue
            ingested = save_uploaded_file(data, path.name)
            if old:
                with db.get_conn() as c:
                    c.execute('UPDATE documents SET title=?, source_type=?, source_url=?, pdf_filename=?, extracted_text=?, html_content=?, page_count=?, updated_at=? WHERE id=?', (ingested['title'], ingested['source_type'], ingested['source_url'], ingested['pdf_filename'], ingested['extracted_text'], ingested['html_content'], ingested['page_count'], db.utc_now(), old['document_id']))
                    c.execute('UPDATE library_documents SET digest=? WHERE library_id=? AND document_id=?', (digest, ident, old['document_id']))
            else:
                doc = db.create_document(**ingested)
                with db.get_conn() as c:
                    c.execute('INSERT INTO library_documents VALUES (?,?,?,?)', (ident, doc['id'], relative, digest))
        except Exception as exc:
            errors.append(f'{relative}: {exc}')
    # Missing files remain linked and readable; a sync never deletes reading history.
    result = get(ident)
    result['missing'] = [k for k in known if k not in paths]
    result['errors'] = errors
    return result


def assign(ident, doc_id, add):
    reject_system_library(ident)
    get(ident)
    with db.get_conn() as c:
        if not c.execute('SELECT 1 FROM documents WHERE id=?', (doc_id,)).fetchone():
            raise ValueError('文档不存在')
        if add:
            c.execute('INSERT OR IGNORE INTO library_documents(library_id,document_id) VALUES (?,?)', (ident, doc_id))
        else:
            c.execute('DELETE FROM library_documents WHERE library_id=? AND document_id=?', (ident, doc_id))
    return get(ident)


def assign_many(ident, doc_ids):
    reject_system_library(ident)
    get(ident)
    ids = list(dict.fromkeys(doc_ids))
    with db.get_conn() as c:
        if ids:
            placeholders = ','.join('?' for _ in ids)
            found = {r['id'] for r in c.execute(f'SELECT id FROM documents WHERE id IN ({placeholders})', ids)}
            if len(found) != len(ids):
                raise ValueError('部分文档不存在，请刷新后重试')
        c.executemany('INSERT OR IGNORE INTO library_documents(library_id, document_id) VALUES (?,?)', [(ident, doc_id) for doc_id in ids])
    return get(ident)


def context(doc_id, query, budget=12000):
    with db.get_conn() as c:
        libraries = [dict(r) for r in c.execute("SELECT l.* FROM libraries l JOIN library_documents ld ON ld.library_id=l.id JOIN documents d ON d.id=ld.document_id WHERE ld.document_id=? AND d.joint_reading=1 AND l.id != COALESCE((SELECT value FROM settings WHERE key='system_unfiled_library_id'), '')", (doc_id,))]
        candidates = []
        terms = set(re.findall(r'[a-z0-9]{3,}|[\u4e00-\u9fff]{2}', query.lower()))
        current = c.execute('SELECT title FROM documents WHERE id=?', (doc_id,)).fetchone()
        terms.update(re.findall(r'[a-z0-9]{3,}|[\u4e00-\u9fff]{2}', (current['title'] if current else '').lower()))
        seen_chunks = set()
        for lib in libraries:
            overview = Path(lib['path']) / OVERVIEW
            if overview.is_file():
                candidates.append((10000, f"阅读库《{lib['name']}》统筹文档", overview.read_text(encoding='utf-8')[:3000]))
            docs = c.execute('SELECT d.id,d.title,d.extracted_text FROM documents d JOIN library_documents ld ON ld.document_id=d.id WHERE ld.library_id=? AND d.id!=?', (lib['id'], doc_id)).fetchall()
            for d in docs:
                sources = [('原文', d['extracted_text'], d['id'])]
                sources += [('笔记：'+r['title'], r['content'], r['id']) for r in c.execute('SELECT id,title,content FROM notes WHERE document_id=?', (d['id'],))]
                sources += [('阅读记录：'+r['title']+' / '+r['role'], r['content'], r['id']) for r in c.execute('SELECT m.id,n.title,m.role,m.content FROM messages m JOIN nodes n ON n.id=m.node_id WHERE n.document_id=?', (d['id'],))]
                for kind, content, source_id in sources:
                    for start in range(0, len(content or ''), 1200):
                        chunk = content[start:start+1200]
                        chunk_id = (d['id'], source_id, start)
                        if chunk_id in seen_chunks:
                            continue
                        seen_chunks.add(chunk_id)
                        score = sum(chunk.lower().count(t) + d['title'].lower().count(t)*3 for t in terms)
                        if score:
                            candidates.append((score, f"《{d['title']}》({kind}, 文档ID {d['id']})", chunk))
        candidates.sort(key=lambda x: -x[0])
        output = []
        for _, label, chunk in candidates:
            piece = f'[{label}]\n{chunk}\n'
            if len(('\n'.join(output)+piece).encode()) > budget:
                continue
            output.append(piece)
        return '\n'.join(output)
