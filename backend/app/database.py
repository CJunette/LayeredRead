import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
import logging

_archive_enabled: set[str] = set()
logger = logging.getLogger(__name__)

from .config import DB_PATH, DEFAULT_GEMINI_MODEL, DEFAULT_READING_PROMPT


def _active_db_path() -> Path:
    env_path = os.environ.get("READING_DB_PATH")
    return Path(env_path) if env_path else DB_PATH


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_conn():
    db_path = _active_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        changed = conn.total_changes > 0
        conn.commit()
        if changed and str(db_path) in _archive_enabled:
            from . import storage
            storage.flush()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                source_type TEXT NOT NULL,
                source_url TEXT,
                pdf_filename TEXT,
                extracted_text TEXT NOT NULL,
                html_content TEXT,
                page_count INTEGER NOT NULL DEFAULT 0,
                joint_reading INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS nodes (
                id TEXT PRIMARY KEY,
                document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE,
                parent_message_id TEXT,
                source_kind TEXT NOT NULL,
                quote_text TEXT,
                quote_meta_json TEXT,
                title TEXT NOT NULL,
                depth INTEGER NOT NULL DEFAULT 0,
                is_open INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                content TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS note_citations (
                id TEXT PRIMARY KEY,
                note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                node_id TEXT,
                message_id TEXT,
                source_kind TEXT NOT NULL,
                quote_text TEXT NOT NULL,
                quote_meta_json TEXT,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_nodes_document_id ON nodes(document_id);
            CREATE INDEX IF NOT EXISTS idx_nodes_parent_id ON nodes(parent_id);
            CREATE INDEX IF NOT EXISTS idx_messages_node_id ON messages(node_id);
            CREATE INDEX IF NOT EXISTS idx_notes_document_id ON notes(document_id);
            CREATE INDEX IF NOT EXISTS idx_note_citations_note_id ON note_citations(note_id);
            CREATE INDEX IF NOT EXISTS idx_note_citations_doc_id ON note_citations(document_id);
            """
        )

        columns = {r['name'] for r in conn.execute('PRAGMA table_info(documents)')}
        if 'joint_reading' not in columns:
            conn.execute('ALTER TABLE documents ADD COLUMN joint_reading INTEGER NOT NULL DEFAULT 0')
            tables = {r['name'] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if {'libraries', 'library_documents'} <= tables:
                conn.execute("""UPDATE documents SET joint_reading=1 WHERE EXISTS (
                    SELECT 1 FROM library_documents ld JOIN libraries l ON l.id=ld.library_id
                    WHERE ld.document_id=documents.id AND l.joint=1)""")

        # Ensure default settings exist
        row = conn.execute("SELECT value FROM settings WHERE key = 'default_prompt'").fetchone()
        if not row:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?)",
                ("default_prompt", DEFAULT_READING_PROMPT),
            )
        row_model = conn.execute("SELECT value FROM settings WHERE key = 'gemini_model'").fetchone()
        if not row_model:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?)",
                ("gemini_model", DEFAULT_GEMINI_MODEL),
            )
        elif not row_model["value"].strip():
            conn.execute(
                "UPDATE settings SET value = ? WHERE key = 'gemini_model'",
                (DEFAULT_GEMINI_MODEL,),
            )


def get_settings() -> dict[str, str]:
    with get_conn() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        data = {r["key"]: r["value"] for r in rows}
    data.setdefault("default_prompt", DEFAULT_READING_PROMPT)
    if not data.get("gemini_model", "").strip():
        data["gemini_model"] = DEFAULT_GEMINI_MODEL
    return data


def update_settings(default_prompt: Optional[str] = None, gemini_model: Optional[str] = None) -> dict[str, str]:
    with get_conn() as conn:
        if default_prompt is not None:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('default_prompt', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (default_prompt,),
            )
        if gemini_model is not None:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('gemini_model', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (gemini_model.strip(),),
            )
    return get_settings()


def create_document(
    title: str,
    source_type: str,
    extracted_text: str,
    source_url: Optional[str] = None,
    pdf_filename: Optional[str] = None,
    html_content: Optional[str] = None,
    page_count: int = 0,
    doc_id: Optional[str] = None,
) -> dict[str, Any]:
    doc_id = doc_id or str(uuid.uuid4())
    root_node_id = str(uuid.uuid4())
    now = utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO documents
                (id, title, source_type, source_url, pdf_filename, extracted_text, html_content, page_count, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (doc_id, title, source_type, source_url, pdf_filename, extracted_text, html_content, page_count, now, now),
        )
        conn.execute(
            """
            INSERT INTO nodes
                (id, document_id, parent_id, parent_message_id, source_kind, quote_text, quote_meta_json, title, depth, is_open, created_at)
            VALUES (?, ?, NULL, NULL, 'root', NULL, NULL, '原始主对话', 0, 1, ?)
            """,
            (root_node_id, doc_id, now),
        )
    return get_document_full(doc_id)  # type: ignore[return-value]


def list_documents() -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT d.id, d.title, d.source_type, d.source_url, d.pdf_filename, d.page_count,
                   d.created_at, d.updated_at,
                   (SELECT COUNT(*) FROM nodes n WHERE n.document_id = d.id AND n.depth > 0) AS branch_count
            FROM documents d
            ORDER BY d.updated_at DESC
            """
        ).fetchall()
        return [dict(r) for r in rows]


def delete_document(doc_id: str) -> Optional[str]:
    with get_conn() as conn:
        row = conn.execute("SELECT pdf_filename FROM documents WHERE id = ?", (doc_id,)).fetchone()
        if not row:
            return None
        pdf_filename = row["pdf_filename"]
        conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        return pdf_filename


def get_document_row(doc_id: str) -> Optional[dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
        return dict(row) if row else None


def _row_to_node(r: sqlite3.Row) -> dict[str, Any]:
    d = dict(r)
    d["is_open"] = bool(d["is_open"])
    d["quote_meta"] = json.loads(d["quote_meta_json"]) if d.get("quote_meta_json") else None
    d.pop("quote_meta_json", None)
    return d


def _row_to_citation(r: sqlite3.Row) -> dict[str, Any]:
    d = dict(r)
    d["quote_meta"] = json.loads(d["quote_meta_json"]) if d.get("quote_meta_json") else None
    d.pop("quote_meta_json", None)
    return d


def get_document_full(doc_id: str) -> Optional[dict[str, Any]]:
    with get_conn() as conn:
        doc_row = conn.execute(
            """
            SELECT id, title, source_type, source_url, pdf_filename, html_content,
                   page_count, joint_reading, created_at, updated_at,
                   length(extracted_text) AS text_length
            FROM documents WHERE id = ?
            """,
            (doc_id,),
        ).fetchone()
        if not doc_row:
            return None

        node_rows = conn.execute(
            "SELECT * FROM nodes WHERE document_id = ? ORDER BY created_at ASC",
            (doc_id,),
        ).fetchall()
        nodes = [_row_to_node(r) for r in node_rows]

        msg_rows = conn.execute(
            """
            SELECT m.* FROM messages m
            JOIN nodes n ON m.node_id = n.id
            WHERE n.document_id = ?
            ORDER BY m.created_at ASC, m.rowid ASC
            """,
            (doc_id,),
        ).fetchall()

        msgs_by_node: dict[str, list[dict[str, Any]]] = {}
        for m in msg_rows:
            msgs_by_node.setdefault(m["node_id"], []).append(dict(m))

        for node in nodes:
            node["messages"] = msgs_by_node.get(node["id"], [])

        note_rows = conn.execute(
            "SELECT * FROM notes WHERE document_id = ? ORDER BY updated_at DESC, created_at DESC",
            (doc_id,),
        ).fetchall()
        cit_rows = conn.execute(
            "SELECT * FROM note_citations WHERE document_id = ? ORDER BY created_at ASC, rowid ASC",
            (doc_id,),
        ).fetchall()
        cits_by_note: dict[str, list[dict[str, Any]]] = {}
        for cr in cit_rows:
            cd = _row_to_citation(cr)
            cits_by_note.setdefault(cd["note_id"], []).append(cd)

        notes: list[dict[str, Any]] = []
        for nr in note_rows:
            nd = dict(nr)
            nd["citations"] = cits_by_note.get(nd["id"], [])
            notes.append(nd)

        doc = dict(doc_row)
        doc["joint_reading"] = bool(doc["joint_reading"])
        doc["nodes"] = nodes
        doc["notes"] = notes
        return doc


def create_branch_node(
    document_id: str,
    parent_id: str,
    source_kind: str,
    quote_text: str,
    title: str,
    parent_message_id: Optional[str] = None,
    quote_meta: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    node_id = str(uuid.uuid4())
    now = utc_now()
    with get_conn() as conn:
        parent = conn.execute(
            "SELECT id, depth, document_id FROM nodes WHERE id = ? AND document_id = ?",
            (parent_id, document_id),
        ).fetchone()
        if not parent:
            raise ValueError("Parent node not found in document")

        depth = int(parent["depth"]) + 1
        meta_json = json.dumps(quote_meta, ensure_ascii=False) if quote_meta is not None else None
        conn.execute(
            """
            INSERT INTO nodes
                (id, document_id, parent_id, parent_message_id, source_kind, quote_text, quote_meta_json, title, depth, is_open, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (node_id, document_id, parent_id, parent_message_id, source_kind, quote_text, meta_json, title, depth, now),
        )
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, document_id))
        row = conn.execute("SELECT * FROM nodes WHERE id = ?", (node_id,)).fetchone()
    node = _row_to_node(row)
    node["messages"] = []
    return node


def update_node(node_id: str, is_open: Optional[bool] = None, title: Optional[str] = None) -> Optional[dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM nodes WHERE id = ?", (node_id,)).fetchone()
        if not row:
            return None
        if is_open is not None:
            conn.execute("UPDATE nodes SET is_open = ? WHERE id = ?", (1 if is_open else 0, node_id))
        if title is not None and title.strip():
            conn.execute("UPDATE nodes SET title = ? WHERE id = ?", (title.strip(), node_id))
        updated = conn.execute("SELECT * FROM nodes WHERE id = ?", (node_id,)).fetchone()
        msgs = conn.execute(
            "SELECT * FROM messages WHERE node_id = ? ORDER BY created_at ASC, rowid ASC",
            (node_id,),
        ).fetchall()
    node = _row_to_node(updated)
    node["messages"] = [dict(m) for m in msgs]
    return node


def delete_node(node_id: str) -> bool:
    with get_conn() as conn:
        row = conn.execute("SELECT depth, document_id FROM nodes WHERE id = ?", (node_id,)).fetchone()
        if not row:
            return False
        if row["depth"] == 0:
            raise ValueError("Cannot delete root conversation node")
        conn.execute("DELETE FROM nodes WHERE id = ?", (node_id,))
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (utc_now(), row["document_id"]))
        return True


def add_message(node_id: str, role: str, content: str) -> dict[str, Any]:
    msg_id = str(uuid.uuid4())
    now = utc_now()
    with get_conn() as conn:
        node = conn.execute("SELECT document_id FROM nodes WHERE id = ?", (node_id,)).fetchone()
        if not node:
            raise ValueError("Node not found")
        conn.execute(
            "INSERT INTO messages (id, node_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
            (msg_id, node_id, role, content, now),
        )
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, node["document_id"]))
        row = conn.execute("SELECT * FROM messages WHERE id = ?", (msg_id,)).fetchone()
    return dict(row)


def edit_user_message_and_truncate(
    node_id: str,
    message_id: str,
    new_content: str,
) -> tuple[list[dict[str, Any]], str]:
    """Update a user message, remove subsequent messages in the same node, and return (remaining_messages, node_title)."""
    now = utc_now()
    cleaned_content = new_content.strip()
    if not cleaned_content:
        raise ValueError("Message content cannot be empty")

    with get_conn() as conn:
        node = conn.execute("SELECT id, document_id, depth, title FROM nodes WHERE id = ?", (node_id,)).fetchone()
        if not node:
            raise ValueError("Node not found")

        target = conn.execute(
            "SELECT rowid, id, role FROM messages WHERE id = ? AND node_id = ?",
            (message_id, node_id),
        ).fetchone()
        if not target:
            raise ValueError("Message not found in node")
        if target["role"] != "user":
            raise ValueError("Only user messages can be edited")

        target_rowid = target["rowid"]

        # Detach any child branch parent_message_id pointing to messages we are removing (preserves child notes!)
        subsequent_rows = conn.execute(
            "SELECT id FROM messages WHERE node_id = ? AND rowid > ?",
            (node_id, target_rowid),
        ).fetchall()
        for sub in subsequent_rows:
            conn.execute(
                "UPDATE nodes SET parent_message_id = NULL WHERE parent_message_id = ?",
                (sub["id"],),
            )

        # Delete messages strictly after target_rowid and update target message
        conn.execute(
            "DELETE FROM messages WHERE node_id = ? AND rowid > ?",
            (node_id, target_rowid),
        )
        conn.execute(
            "UPDATE messages SET content = ?, created_at = ? WHERE id = ?",
            (cleaned_content, now, message_id),
        )

        # Check if this edited message is the first message in a branch node; if so, refresh node title
        first_msg = conn.execute(
            "SELECT id FROM messages WHERE node_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 1",
            (node_id,),
        ).fetchone()
        node_title = node["title"]
        if node["depth"] > 0 and first_msg and first_msg["id"] == message_id:
            q_clean = " ".join(cleaned_content.split())
            node_title = (q_clean[:34] + "…") if len(q_clean) > 34 else q_clean
            conn.execute("UPDATE nodes SET title = ? WHERE id = ?", (node_title, node_id))

        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, node["document_id"]))

        remaining = conn.execute(
            "SELECT * FROM messages WHERE node_id = ? ORDER BY created_at ASC, rowid ASC",
            (node_id,),
        ).fetchall()

    return [dict(m) for m in remaining], node_title


def get_node_with_ancestors(node_id: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Return (document_row, ancestor_chain_with_messages) from root down to node_id."""
    with get_conn() as conn:
        current = conn.execute("SELECT * FROM nodes WHERE id = ?", (node_id,)).fetchone()
        if not current:
            raise ValueError("Node not found")
        doc_row = conn.execute("SELECT * FROM documents WHERE id = ?", (current["document_id"],)).fetchone()
        if not doc_row:
            raise ValueError("Document not found")

        chain_rows = [current]
        pid = current["parent_id"]
        while pid:
            parent = conn.execute("SELECT * FROM nodes WHERE id = ?", (pid,)).fetchone()
            if not parent:
                break
            chain_rows.append(parent)
            pid = parent["parent_id"]
        chain_rows.reverse()

        chain: list[dict[str, Any]] = []
        for r in chain_rows:
            node = _row_to_node(r)
            msgs = conn.execute(
                "SELECT * FROM messages WHERE node_id = ? ORDER BY created_at ASC, rowid ASC",
                (node["id"],),
            ).fetchall()
            node["messages"] = [dict(m) for m in msgs]
            chain.append(node)

        return dict(doc_row), chain


# ---------- Annotated Notes & Citations ----------


def _get_note_with_citations_conn(conn: sqlite3.Connection, note_id: str) -> Optional[dict[str, Any]]:
    row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
    if not row:
        return None
    cits = conn.execute(
        "SELECT * FROM note_citations WHERE note_id = ? ORDER BY created_at ASC, rowid ASC",
        (note_id,),
    ).fetchall()
    d = dict(row)
    d["citations"] = [_row_to_citation(c) for c in cits]
    return d


def get_note_with_citations(note_id: str) -> Optional[dict[str, Any]]:
    with get_conn() as conn:
        return _get_note_with_citations_conn(conn, note_id)


def attach_pdf_to_document(
    doc_id: str,
    pdf_filename: str,
    extracted_text: str,
    page_count: int,
) -> Optional[dict[str, Any]]:
    now = utc_now()
    with get_conn() as conn:
        existing = conn.execute("SELECT id FROM documents WHERE id = ?", (doc_id,)).fetchone()
        if not existing:
            return None
        conn.execute(
            """
            UPDATE documents
            SET source_type = 'pdf',
                pdf_filename = ?,
                extracted_text = ?,
                page_count = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (pdf_filename, extracted_text, page_count, now, doc_id),
        )
    return get_document_full(doc_id)


def create_note(
    document_id: str,
    title: str,
    content: str = "",
    initial_citation: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    note_id = str(uuid.uuid4())
    now = utc_now()
    clean_title = title.strip() or "未命名笔记"
    with get_conn() as conn:
        doc = conn.execute("SELECT id FROM documents WHERE id = ?", (document_id,)).fetchone()
        if not doc:
            raise ValueError("Document not found")
        conn.execute(
            "INSERT INTO notes (id, document_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (note_id, document_id, clean_title, content, now, now),
        )
        if initial_citation:
            cit_id = str(uuid.uuid4())
            meta = initial_citation.get("quote_meta")
            meta_json = json.dumps(meta, ensure_ascii=False) if meta is not None else None
            conn.execute(
                """
                INSERT INTO note_citations
                    (id, note_id, document_id, node_id, message_id, source_kind, quote_text, quote_meta_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cit_id,
                    note_id,
                    document_id,
                    initial_citation.get("node_id"),
                    initial_citation.get("message_id"),
                    initial_citation["source_kind"],
                    initial_citation["quote_text"],
                    meta_json,
                    now,
                ),
            )
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, document_id))
        note = _get_note_with_citations_conn(conn, note_id)
    assert note is not None
    return note


def update_note(note_id: str, title: Optional[str] = None, content: Optional[str] = None) -> Optional[dict[str, Any]]:
    now = utc_now()
    with get_conn() as conn:
        row = conn.execute("SELECT document_id FROM notes WHERE id = ?", (note_id,)).fetchone()
        if not row:
            return None
        if title is not None:
            conn.execute("UPDATE notes SET title = ?, updated_at = ? WHERE id = ?", (title.strip() or "未命名笔记", now, note_id))
        if content is not None:
            conn.execute("UPDATE notes SET content = ?, updated_at = ? WHERE id = ?", (content, now, note_id))
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, row["document_id"]))
        return _get_note_with_citations_conn(conn, note_id)


def delete_note(note_id: str) -> bool:
    with get_conn() as conn:
        row = conn.execute("SELECT document_id FROM notes WHERE id = ?", (note_id,)).fetchone()
        if not row:
            return False
        conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (utc_now(), row["document_id"]))
        return True


def add_citation_to_note(
    note_id: str,
    source_kind: str,
    quote_text: str,
    node_id: Optional[str] = None,
    message_id: Optional[str] = None,
    quote_meta: Optional[dict[str, Any]] = None,
) -> Optional[dict[str, Any]]:
    cit_id = str(uuid.uuid4())
    now = utc_now()
    meta_json = json.dumps(quote_meta, ensure_ascii=False) if quote_meta is not None else None
    with get_conn() as conn:
        row = conn.execute("SELECT document_id FROM notes WHERE id = ?", (note_id,)).fetchone()
        if not row:
            return None
        conn.execute(
            """
            INSERT INTO note_citations
                (id, note_id, document_id, node_id, message_id, source_kind, quote_text, quote_meta_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (cit_id, note_id, row["document_id"], node_id, message_id, source_kind, quote_text, meta_json, now),
        )
        conn.execute("UPDATE notes SET updated_at = ? WHERE id = ?", (now, note_id))
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, row["document_id"]))
        return _get_note_with_citations_conn(conn, note_id)


def delete_citation(citation_id: str) -> Optional[dict[str, Any]]:
    now = utc_now()
    with get_conn() as conn:
        row = conn.execute("SELECT note_id, document_id FROM note_citations WHERE id = ?", (citation_id,)).fetchone()
        if not row:
            return None
        conn.execute("DELETE FROM note_citations WHERE id = ?", (citation_id,))
        conn.execute("UPDATE notes SET updated_at = ? WHERE id = ?", (now, row["note_id"]))
        conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (now, row["document_id"]))
        return _get_note_with_citations_conn(conn, row["note_id"])
