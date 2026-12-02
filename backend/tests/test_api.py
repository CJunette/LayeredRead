"""End-to-end verification tests for MultiLayer Paper Reading backend."""
import io
import tempfile
from pathlib import Path

import pymupdf
from fastapi.testclient import TestClient

from app import config, database as db
from app.gemini_client import build_hierarchical_context
from app.main import app


def make_sample_pdf_bytes() -> bytes:
    doc = pymupdf.open()
    p1 = doc.new_page()
    p1.insert_text(
        (72, 72),
        "Attention Is All You Need\n\n"
        "Abstract: The dominant sequence transduction models are based on complex recurrent or convolutional neural networks.\n"
        "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.\n"
        "Scaled Dot-Product Attention computes softmax(QK^T / sqrt(d_k))V.",
    )
    p2 = doc.new_page()
    p2.insert_text(
        (72, 72),
        "Section 3.2.2 Multi-Head Attention\n"
        "Instead of performing a single attention function with d_model-dimensional keys, values and queries,\n"
        "we found it beneficial to linearly project the queries, keys and values h times.",
    )
    buf = io.BytesIO()
    doc.save(buf)
    doc.close()
    return buf.getvalue()


def run_tests() -> None:
    # Use isolated temporary DB and PDF directory so we don't pollute user data
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        db.DB_PATH = tmp_path / "test.db"
        config.DB_PATH = tmp_path / "test.db"
        config.PDF_DIR = tmp_path / "pdfs"
        config.PDF_DIR.mkdir(parents=True, exist_ok=True)

        # Patch module references
        import app.ingestion as ingestion_mod
        import app.main as main_mod

        ingestion_mod.PDF_DIR = config.PDF_DIR
        main_mod.PDF_DIR = config.PDF_DIR

        with TestClient(app) as client:
            # 1. Health & Settings & Auth Status
            assert client.get("/api/health").json() == {"status": "ok"}
            auth = client.get("/api/auth/status").json()
            assert auth["cli_installed"] is True

            settings = client.get("/api/settings").json()
            assert "default_prompt" in settings and len(settings["default_prompt"]) > 20

            # 2. Upload PDF
            pdf_bytes = make_sample_pdf_bytes()
            up_res = client.post(
                "/api/documents/upload",
                files={"file": ("transformer.pdf", pdf_bytes, "application/pdf")},
            )
            assert up_res.status_code == 200, up_res.text
            doc = up_res.json()
            doc_id = doc["id"]
            assert doc["source_type"] == "pdf"
            assert doc["page_count"] == 2
            assert len(doc["nodes"]) == 1
            root_id = doc["nodes"][0]["id"]

            # PDF serving check
            pdf_get = client.get(f"/api/documents/{doc_id}/pdf")
            assert pdf_get.status_code == 200
            assert pdf_get.content[:5] == b"%PDF-"

            # 3. Simulate Root Q&A + Recursive Multi-layer Branches (L1 from root, L2 from L1, sibling L1 from PDF)
            db.add_message(root_id, "user", "请精读这篇论文")
            root_ans = db.add_message(
                root_id,
                "assistant",
                "核心公式是 Scaled Dot-Product Attention：$Attention(Q,K,V)=softmax(\\frac{QK^T}{\\sqrt{d_k}})V$。",
            )

            # L1 from root reply
            l1_res = client.post(
                f"/api/documents/{doc_id}/nodes",
                json={
                    "parent_id": root_id,
                    "parent_message_id": root_ans["id"],
                    "source_kind": "message",
                    "quote_text": "Scaled Dot-Product Attention",
                    "quote_meta": {"message_id": root_ans["id"]},
                    "title": "为什么除以 sqrt(d_k)？",
                },
            )
            assert l1_res.status_code == 200
            l1 = l1_res.json()
            assert l1["depth"] == 1
            assert l1["is_open"] is True

            db.add_message(l1["id"], "user", "为什么要除以 sqrt(d_k)？")
            l1_ans = db.add_message(l1["id"], "assistant", "因为当 d_k 较大时，点积方差会随 d_k 线性增大，导致 softmax 进入梯度饱和区。")

            # L2 nested under L1 (multi-layer recursion!)
            l2_res = client.post(
                f"/api/documents/{doc_id}/nodes",
                json={
                    "parent_id": l1["id"],
                    "parent_message_id": l1_ans["id"],
                    "source_kind": "message",
                    "quote_text": "softmax 进入梯度饱和区",
                    "quote_meta": {"message_id": l1_ans["id"]},
                    "title": "梯度饱和区怎么理解？",
                },
            )
            assert l2_res.status_code == 200
            l2 = l2_res.json()
            assert l2["depth"] == 2
            db.add_message(l2["id"], "user", "能举个数值例子说明梯度饱和吗？")
            db.add_message(l2["id"], "assistant", "当输入 logits 差距很大如 [100, 0] 时，softmax 输出近似 [1, 0]，导数接近 0。")

            # Sibling L1 from PDF page 2
            pdf_branch_res = client.post(
                f"/api/documents/{doc_id}/nodes",
                json={
                    "parent_id": root_id,
                    "source_kind": "pdf",
                    "quote_text": "linearly project the queries, keys and values h times",
                    "quote_meta": {"page": 2, "rects": [{"x": 0.1, "y": 0.2, "w": 0.5, "h": 0.03}]},
                    "title": "为什么要投影 h 次？",
                },
            )
            assert pdf_branch_res.status_code == 200
            pdf_branch = pdf_branch_res.json()
            db.add_message(pdf_branch["id"], "user", "为什么要投影 h 次？")
            db.add_message(pdf_branch["id"], "assistant", "多头允许模型在不同表示子空间并行关注不同信息。SIBLING_SECRET_MARKER")

            # 4. Verify ancestor context isolation: L2 must see Root + L1, MUST NOT see sibling pdf_branch!
            doc_row, chain = db.get_node_with_ancestors(l2["id"])
            ctx = build_hierarchical_context(doc_row, chain, "还有别的缓解方法吗？")
            assert "Attention Is All You Need" in ctx
            assert "Scaled Dot-Product Attention" in ctx
            assert "点积方差会随 d_k 线性增大" in ctx
            assert "SIBLING_SECRET_MARKER" not in ctx

            # 5. Verify toggling node open/closed persists
            toggle_res = client.patch(f"/api/nodes/{l1['id']}", json={"is_open": False})
            assert toggle_res.status_code == 200
            assert toggle_res.json()["is_open"] is False

            # 6. Verify hierarchical Markdown export
            exp_res = client.get(f"/api/documents/{doc_id}/export.md")
            assert exp_res.status_code == 200
            md = exp_res.text
            assert "## 探索路径总览（提问树）" in md
            assert "### 1 [L1] 为什么除以 sqrt(d_k)？" in md
            assert "#### 1.1 [L2] 梯度饱和区怎么理解？" in md
            assert "### 2 [L1] 为什么要投影 h 次？" in md
            assert "PDF 第 2 页" in md

            # 7. Verify frontend SPA index.html served at /
            spa_res = client.get("/")
            assert spa_res.status_code == 200
            assert "LayeredRead" in spa_res.text

            print("ALL BACKEND & EXPORT VERIFICATION TESTS PASSED!")
            print("\n--- Sample Exported Markdown Preview ---")
            print(md[:1200])


if __name__ == "__main__":
    run_tests()
