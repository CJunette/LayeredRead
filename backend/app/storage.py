"""Durable per-document archives used to rebuild the local reading index.

SQLite is the live index. Each committed change marks affected records dirty;
archives are written atomically and pending records are retried on startup.
"""
from __future__ import annotations

import json
import logging
import os
import sqlite3
import re
import tempfile
import threading
from pathlib import Path

from . import database as db
from .config import DATA_DIR, PDF_DIR, WEBPAGE_DIR
from .exporter import export_document_markdown, export_notes_markdown

log = logging.getLogger(__name__)
_lock = threading.RLock()


def root() -> Path:
    override = os.environ.get('READING_LIBRARY_ROOT')
    if override:
        return Path(override)
    # Tests and alternate databases should never write into the real library.
    if os.environ.get('READING_DB_PATH') or db._active_db_path().resolve() != (DATA_DIR / 'reading.db').resolve():
        return db._active_db_path().parent / 'library'
    return DATA_DIR / 'library'


def _atomic_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix='.layeredread-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def _write(path: Path, text: str) -> None:
    _atomic_bytes(path, text.encode('utf-8'))


def setup(conn: sqlite3.Connection) -> None:
    conn.execute('CREATE TABLE IF NOT EXISTS archive_dirty (document_id TEXT PRIMARY KEY)')
    for table in ('settings', 'libraries', 'library_documents'):
        for event in ('INSERT', 'UPDATE', 'DELETE'):
            trigger = f"archive_catalog_{table}_{event.lower()}"
            conn.execute(f"DROP TRIGGER IF EXISTS {trigger}")
            conn.execute(f"CREATE TRIGGER {trigger} AFTER {event} ON {table} BEGIN INSERT INTO archive_dirty(document_id) SELECT '__catalog__' WHERE NOT EXISTS (SELECT 1 FROM archive_dirty WHERE document_id='__catalog__'); END")
    for table, expressions in {
        'documents': ('NEW.id', 'OLD.id'),
        'nodes': ('NEW.document_id', 'OLD.document_id'),
        'notes': ('NEW.document_id', 'OLD.document_id'),
        'note_citations': ('NEW.document_id', 'OLD.document_id'),
        'messages': ('(SELECT document_id FROM nodes WHERE id=NEW.node_id)', '(SELECT document_id FROM nodes WHERE id=OLD.node_id)'),
        'library_documents': ('NEW.document_id', 'OLD.document_id'),
    }.items():
        for event, expr in [('INSERT', expressions[0]), ('UPDATE', expressions[0]), ('DELETE', expressions[1])]:
            conn.execute(f'''CREATE TRIGGER IF NOT EXISTS archive_{table}_{event.lower()} AFTER {event} ON {table}
                BEGIN INSERT OR IGNORE INTO archive_dirty(document_id) SELECT {expr} WHERE {expr} IS NOT NULL; END''')


def _record(conn: sqlite3.Connection, doc_id: str) -> dict | None:
    row = conn.execute('SELECT * FROM documents WHERE id=?', (doc_id,)).fetchone()
    if not row:
        return None
    def rows(sql, args=(doc_id,)):
        return [dict(row) for row in conn.execute(sql, args)]
    return {'format': 1, 'document': dict(row),
            'nodes': rows('SELECT * FROM nodes WHERE document_id=? ORDER BY depth, created_at, rowid'),
            'messages': rows('SELECT m.* FROM messages m JOIN nodes n ON n.id=m.node_id WHERE n.document_id=? ORDER BY m.rowid'),
            'notes': rows('SELECT * FROM notes WHERE document_id=? ORDER BY rowid'),
            'citations': rows('SELECT * FROM note_citations WHERE document_id=? ORDER BY rowid'),
            'memberships': rows('SELECT * FROM library_documents WHERE document_id=?')}


def _save_document(conn: sqlite3.Connection, doc_id: str) -> None:
    record = _record(conn, doc_id)
    if record is None:
        # Preserve deleted material but exclude it from index recovery.
        for folder in (root() / 'articles').glob(f'*--{doc_id}'):
            _write(folder / '.deleted', 'Removed from LayeredRead; files retained.\n')
        return
    articles = root() / 'articles'
    articles.mkdir(parents=True, exist_ok=True)
    matches = list(articles.glob(f'*--{doc_id}'))
    safe_title = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', record['document']['title']).strip(' .')[:80] or 'Untitled'
    folder = matches[0] if matches else articles / f'{safe_title}--{doc_id}'
    folder.mkdir(parents=True, exist_ok=True)
    (folder / '.deleted').unlink(missing_ok=True)
    full = db.get_document_full(doc_id)
    if full is None:
        raise RuntimeError(f'Document disappeared: {doc_id}')
    doc = record['document']
    _write(folder / 'reading.md', export_document_markdown(full))
    _write(folder / 'notes.md', export_notes_markdown(full))
    _write(folder / 'article.txt', doc['extracted_text'])
    _write(folder / 'profile.md', f"# {doc['title']}\n\n- 文档 ID：{doc_id}\n- 来源：{doc.get('source_url') or doc['source_type']}\n- 更新：{doc['updated_at']}\n\n阅读记录和笔记分别见 reading.md 与 notes.md。完整数据见 record.json。\n")
    if doc['pdf_filename']:
        source = PDF_DIR / doc['pdf_filename']
        if source.is_file():
            target = folder / 'source.pdf'
            if not target.exists() or source.stat().st_size != target.stat().st_size or source.read_bytes() != target.read_bytes():
                _atomic_bytes(target, source.read_bytes())
    webpage = WEBPAGE_DIR / f'{doc_id}.html'
    if webpage.is_file():
        target = folder / 'source.html'
        data = webpage.read_bytes()
        if not target.exists() or target.read_bytes() != data:
            _atomic_bytes(target, data)
    # Write the complete record last so an interrupted update is retried via archive_dirty.
    _write(folder / 'record.json', json.dumps(record, ensure_ascii=False, indent=2) + '\n')


def _save_catalog(conn: sqlite3.Connection) -> None:
    catalog = {'format': 1, 'settings': [dict(r) for r in conn.execute('SELECT * FROM settings')],
               'libraries': [dict(r) for r in conn.execute('SELECT * FROM libraries')]}
    _write(root() / 'catalog.json', json.dumps(catalog, ensure_ascii=False, indent=2) + '\n')
    for lib in catalog['libraries']:
        directory = Path(lib['path'])
        if directory.is_dir() and directory.resolve().is_relative_to(root().resolve()):
            members = [dict(r) for r in conn.execute('SELECT document_id, relative_path FROM library_documents WHERE library_id=?', (lib['id'],))]
            _write(directory / '.layeredread-library.json', json.dumps({'format': 1, 'library': lib, 'documents': members}, ensure_ascii=False, indent=2) + '\n')


def flush() -> None:
    with _lock:
        conn = sqlite3.connect(str(db._active_db_path()), timeout=30)
        conn.row_factory = sqlite3.Row
        try:
            pending = [r[0] for r in conn.execute('SELECT document_id FROM archive_dirty')]
            for doc_id in pending:
                try:
                    # Block writers until the matching archive and dirty flag are committed.
                    conn.execute('BEGIN IMMEDIATE')
                    if doc_id == '__catalog__':
                        _save_catalog(conn)
                    else:
                        _save_document(conn, doc_id)
                    conn.execute('DELETE FROM archive_dirty WHERE document_id=?', (doc_id,))
                    conn.commit()
                except Exception:
                    conn.rollback()
                    log.exception('Could not archive document %s; it remains pending', doc_id)
        finally:
            conn.close()


def migrate() -> None:
    root().mkdir(parents=True, exist_ok=True)
    with db.get_conn() as conn:
        setup(conn)
        marker = conn.execute("SELECT value FROM settings WHERE key='archive_migration_v1'").fetchone()
        if not marker:
            # Take a consistent SQLite backup before recording migration state.
            backup = root() / 'pre-migration-reading.db'
            if not backup.exists():
                target = sqlite3.connect(str(backup))
                try:
                    conn.backup(target)
                finally:
                    target.close()
            conn.execute('INSERT OR IGNORE INTO archive_dirty SELECT id FROM documents')
            conn.execute("INSERT OR IGNORE INTO archive_dirty VALUES ('__catalog__')")
            conn.execute("INSERT INTO settings(key,value) VALUES('archive_migration_v1','1')")
    flush()


def rebuild_index(archive_root: Path, destination: Path) -> dict:
    """Rebuild into a new, empty data directory; never overwrite an existing index."""
    archive_root = archive_root.resolve()
    destination = destination.resolve()
    if (destination / 'reading.db').exists():
        raise ValueError('目标目录中已有 reading.db；请选择新的恢复目录')
    catalog_file = archive_root / 'catalog.json'
    if not catalog_file.is_file():
        raise ValueError('缺少 catalog.json，无法恢复阅读库归类')
    catalog = json.loads(catalog_file.read_text(encoding='utf-8'))
    records = []
    for file in sorted((archive_root / 'articles').glob('*/record.json')):
        if not (file.parent / '.deleted').exists():
            records.append((file.parent, json.loads(file.read_text(encoding='utf-8'))))
    destination.mkdir(parents=True, exist_ok=True)
    dest_db = destination / 'reading.db'
    previous = os.environ.get('READING_DB_PATH')
    os.environ['READING_DB_PATH'] = str(dest_db)
    try:
        from . import libraries
        db.init_db()
        libraries.init()
        with db.get_conn() as conn:
            conn.execute('DELETE FROM settings')
            conn.executemany('INSERT INTO settings(key,value) VALUES (:key,:value)', catalog['settings'])
            conn.executemany('INSERT INTO libraries(id,path,name,joint) VALUES (:id,:path,:name,:joint)', catalog['libraries'])
            for folder, record in records:
                doc = record['document']
                if 'joint_reading' not in doc:
                    enabled_libraries = {lib['id'] for lib in catalog['libraries'] if lib.get('joint')}
                    doc['joint_reading'] = int(any(m['library_id'] in enabled_libraries for m in record.get('memberships', [])))
                conn.execute('INSERT INTO documents(id,title,source_type,source_url,pdf_filename,extracted_text,html_content,page_count,joint_reading,created_at,updated_at) VALUES (:id,:title,:source_type,:source_url,:pdf_filename,:extracted_text,:html_content,:page_count,:joint_reading,:created_at,:updated_at)', doc)
                conn.executemany('INSERT INTO nodes(id,document_id,parent_id,parent_message_id,source_kind,quote_text,quote_meta_json,title,depth,is_open,created_at) VALUES (:id,:document_id,:parent_id,:parent_message_id,:source_kind,:quote_text,:quote_meta_json,:title,:depth,:is_open,:created_at)', record['nodes'])
                conn.executemany('INSERT INTO messages(id,node_id,role,content,created_at) VALUES (:id,:node_id,:role,:content,:created_at)', record['messages'])
                conn.executemany('INSERT INTO notes(id,document_id,title,content,created_at,updated_at) VALUES (:id,:document_id,:title,:content,:created_at,:updated_at)', record['notes'])
                conn.executemany('INSERT INTO note_citations(id,note_id,document_id,node_id,message_id,source_kind,quote_text,quote_meta_json,created_at) VALUES (:id,:note_id,:document_id,:node_id,:message_id,:source_kind,:quote_text,:quote_meta_json,:created_at)', record['citations'])
                conn.executemany('INSERT INTO library_documents(library_id,document_id,relative_path,digest) VALUES (:library_id,:document_id,:relative_path,:digest)', record['memberships'])
                pdf = folder / 'source.pdf'
                if doc['pdf_filename'] and pdf.exists():
                    pdf_dir = destination / 'pdfs'
                    pdf_dir.mkdir(exist_ok=True)
                    _atomic_bytes(pdf_dir / Path(doc['pdf_filename']).name, pdf.read_bytes())
                webpage = folder / 'source.html'
                if webpage.exists():
                    web_dir = destination / 'webpages'
                    web_dir.mkdir(exist_ok=True)
                    _atomic_bytes(web_dir / f"{doc['id']}.html", webpage.read_bytes())
        return {'documents': len(records), 'database': str(dest_db)}
    finally:
        if previous is None:
            os.environ.pop('READING_DB_PATH', None)
        else:
            os.environ['READING_DB_PATH'] = previous
