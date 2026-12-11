import asyncio
import hashlib
import ipaddress
import logging
import os
import re
import shutil
import uuid
from html import escape as html_escape
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urljoin, urlparse

import httpx
import pymupdf
import trafilatura
from bs4 import BeautifulSoup

from .config import IMG_CACHE_DIR, PDF_DIR, WEBPAGE_DIR

logger = logging.getLogger(__name__)

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    "Cache-Control": "no-cache",
    "Upgrade-Insecure-Requests": "1",
}


def _is_pdf_bytes(data: bytes) -> bool:
    return data.lstrip()[:5] == b"%PDF-"


def _resolve_chrome_binary() -> str | None:
    candidates = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ]
    for path in candidates:
        if os.path.exists(path) and os.access(path, os.X_OK):
            return path
    for name in ("google-chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            return found
    return None


def _looks_like_spa_shell(extracted_text: str) -> bool:
    txt = (extracted_text or "").strip()
    if len(txt) < 600:
        return True
    head = txt[:500].lower()
    markers = (
        "正在加载",
        "正在取这篇稿子",
        "正在获取",
        "加载中",
        "loading...",
        "please enable javascript",
        "javascript is required",
        "you need to enable javascript",
    )
    return any(m in head for m in markers) and len(txt) < 1500


async def _render_url_via_chrome(url: str) -> str | None:
    """Use local headless Chrome to execute client-side JS and dump the fully rendered DOM."""
    chrome = _resolve_chrome_binary()
    if not chrome:
        return None
    try:
        proc = await asyncio.create_subprocess_exec(
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--virtual-time-budget=8000",
            "--dump-dom",
            url,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _stderr = await asyncio.wait_for(proc.communicate(), timeout=25.0)
        if proc.returncode == 0 and stdout:
            rendered = stdout.decode("utf-8", errors="replace").strip()
            if len(rendered) > 500:
                return rendered
    except Exception as exc:
        logger.warning("Headless Chrome rendering failed for %s: %s", url, exc)
    return None


def prepare_renderable_html(
    raw_html: str,
    source_url: str | None = None,
    strip_scripts: bool = False,
) -> str:
    """Prepare raw HTML for clean local iframe rendering with original CSS/images resolved via <base>."""
    cleaned = re.sub(
        r'<meta[^>]+http-equiv=["\']?content-security-policy["\']?[^>]*>',
        "",
        raw_html,
        flags=re.IGNORECASE,
    )
    if strip_scripts:
        # Remove scripts from Chrome-rendered SPA snapshots so they don't re-run against localhost and wipe content
        cleaned = re.sub(r"<script\b[^>]*>.*?</script>", "", cleaned, flags=re.IGNORECASE | re.DOTALL)
        # Promote lazy-loaded data-src images to src
        cleaned = re.sub(
            r'(<img\b[^>]*?)\sdata-src=(["\']https?://[^"\']+["\'])',
            lambda m: m.group(0) if re.search(r'\ssrc=["\']https?://', m.group(1), re.I) else f'{m.group(1)} src={m.group(2)}',
            cleaned,
            flags=re.IGNORECASE,
        )

    inject_tags: list[str] = []
    if source_url and not re.search(r"<base\b", cleaned, flags=re.IGNORECASE):
        inject_tags.append(f'<base href="{html_escape(source_url, quote=True)}">')
    if not re.search(r'<meta[^>]+name=["\']?referrer["\']?', cleaned, flags=re.IGNORECASE):
        inject_tags.append('<meta name="referrer" content="no-referrer">')

    if inject_tags:
        tag_str = "".join(inject_tags)
        if re.search(r"<head\b[^>]*>", cleaned, flags=re.IGNORECASE):
            cleaned = re.sub(r"(<head\b[^>]*>)", rf"\1{tag_str}", cleaned, count=1, flags=re.IGNORECASE)
        else:
            cleaned = f'<!doctype html><html><head><meta charset="utf-8">{tag_str}</head><body>{cleaned}</body></html>'
    return cleaned


def save_cached_webpage(
    doc_id: str,
    raw_html: str,
    source_url: str | None = None,
    strip_scripts: bool = False,
) -> Path:
    WEBPAGE_DIR.mkdir(parents=True, exist_ok=True)
    path = WEBPAGE_DIR / f"{doc_id}.html"
    path.write_text(
        prepare_renderable_html(raw_html, source_url, strip_scripts=strip_scripts),
        encoding="utf-8",
    )
    return path


async def ensure_cached_webpage(doc_id: str, source_url: str | None) -> Path | None:
    path = WEBPAGE_DIR / f"{doc_id}.html"
    if path.exists():
        return path
    if not source_url:
        return None
    content, _ct, encoding, effective_url = await _fetch_url_bytes(source_url)
    if _is_pdf_bytes(content):
        return None
    try:
        raw_html = content.decode(encoding or "utf-8", errors="replace")
    except LookupError:
        raw_html = content.decode("utf-8", errors="replace")

    _, extracted_preview = _parse_html_content(raw_html, source_url=source_url)
    used_chrome = False
    if _looks_like_spa_shell(extracted_preview):
        rendered = await _render_url_via_chrome(source_url)
        if rendered:
            raw_html = rendered
            used_chrome = True

    return save_cached_webpage(doc_id, raw_html, effective_url, strip_scripts=used_chrome)


def _is_safe_public_http_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "127.0.0.1", "::1", "0.0.0.0"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            return False
    except ValueError:
        pass
    return True


def _make_proxy_url(proxy_base: str, img_url: str, source_url: str | None) -> str:
    q_url = quote(img_url, safe="")
    q_ref = quote(source_url or "", safe="")
    return f"{proxy_base}/api/image-proxy?url={q_url}&referer={q_ref}"


def rewrite_webpage_images_for_proxy(html: str, source_url: str | None, proxy_base: str) -> str:
    """
    Rewrite <img> (and <source srcset>) URLs in cached webpage HTML to route through our
    local Referer-aware /api/image-proxy so hotlink-protected CDNs (e.g. QbitAI / Tencent COS,
    WeChat, Zhihu) render cleanly inside the localhost iframe despite <base href> & Referer rules.
    """
    if not html or not proxy_base:
        return html
    soup = BeautifulSoup(html, "html.parser")
    base_url = source_url or ""
    if not base_url:
        base_tag = soup.find("base", href=True)
        if base_tag:
            base_url = str(base_tag["href"]).strip()

    def resolve_and_proxy(raw_val: str) -> str | None:
        val = (raw_val or "").strip()
        if not val or val.startswith(("data:", "blob:", "javascript:", "#")):
            return None
        if "/api/image-proxy?" in val:
            return None
        abs_url = urljoin(base_url, val) if base_url else val
        if not abs_url.startswith(("http://", "https://")):
            return None
        return _make_proxy_url(proxy_base, abs_url, base_url)

    for img in soup.find_all("img"):
        # Prefer lazy-load real image URLs if src is empty or an inline placeholder
        src = str(img.get("src") or "").strip()
        if not src or src.startswith("data:"):
            for lazy_attr in ("data-src", "data-original", "data-actualsrc", "data-lazy-src", "data-url"):
                cand = str(img.get(lazy_attr) or "").strip()
                if cand and not cand.startswith("data:"):
                    src = cand
                    break
        proxied = resolve_and_proxy(src)
        if proxied:
            img["src"] = proxied
        # Rewrite or clear srcset so browser doesn't bypass proxy with a direct hotlink-blocked URL
        if img.get("srcset"):
            new_entries: list[str] = []
            for part in str(img["srcset"]).split(","):
                tokens = part.strip().split()
                if not tokens:
                    continue
                p_url = resolve_and_proxy(tokens[0])
                if p_url:
                    new_entries.append(" ".join([p_url, *tokens[1:]]))
            if new_entries:
                img["srcset"] = ", ".join(new_entries)
            else:
                del img["srcset"]

    for source_tag in soup.find_all("source", srcset=True):
        new_entries = []
        for part in str(source_tag["srcset"]).split(","):
            tokens = part.strip().split()
            if not tokens:
                continue
            p_url = resolve_and_proxy(tokens[0])
            if p_url:
                new_entries.append(" ".join([p_url, *tokens[1:]]))
        if new_entries:
            source_tag["srcset"] = ", ".join(new_entries)

    return str(soup)


async def fetch_proxied_image(url: str, referer: str = "") -> tuple[bytes, str]:
    """
    Fetch an external image with smart Referer fallback (full page Referer -> origin Referer -> no Referer)
    and cache it on disk under data/img_cache/ for fast repeat loads.
    """
    if not _is_safe_public_http_url(url):
        raise ValueError("不支持或不允许的图片地址")

    cache_key = hashlib.sha256(f"{url}\n{referer}".encode("utf-8")).hexdigest()
    bin_path = IMG_CACHE_DIR / f"{cache_key}.bin"
    ct_path = IMG_CACHE_DIR / f"{cache_key}.ct"
    if bin_path.exists() and ct_path.exists():
        try:
            return bin_path.read_bytes(), ct_path.read_text(encoding="utf-8").strip() or "image/png"
        except Exception:
            pass

    referer_candidates: list[str | None] = []
    if referer and referer.startswith(("http://", "https://")):
        referer_candidates.append(referer)
        rp = urlparse(referer)
        origin_ref = f"{rp.scheme}://{rp.netloc}/"
        if origin_ref != referer:
            referer_candidates.append(origin_ref)
    # Also try image's own origin & empty Referer as fallbacks
    up = urlparse(url)
    img_origin = f"{up.scheme}://{up.netloc}/"
    if img_origin not in referer_candidates:
        referer_candidates.append(img_origin)
    referer_candidates.append(None)

    base_headers = {
        "User-Agent": BROWSER_HEADERS["User-Agent"],
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    }

    last_status = 502
    async with httpx.AsyncClient(follow_redirects=True, timeout=18.0) as client:
        for ref in referer_candidates:
            hdrs = dict(base_headers)
            if ref:
                hdrs["Referer"] = ref
            try:
                resp = await client.get(url, headers=hdrs)
            except Exception as exc:
                logger.warning("Image proxy fetch error for %s: %s", url, exc)
                continue
            last_status = resp.status_code
            ct = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
            data = resp.content
            # Reject XML/HTML error bodies disguised with 200/403 (e.g. Tencent COS AccessDenied XML)
            head_snip = data[:64].lstrip()
            looks_like_error_doc = (
                ct in ("application/xml", "text/xml", "text/html")
                or head_snip.startswith((b"<?xml", b"<Error", b"<!DOCTYPE html", b"<html"))
            )
            if resp.status_code == 200 and data and not looks_like_error_doc:
                final_ct = ct if ct.startswith("image/") or ct == "application/octet-stream" else "image/png"
                if final_ct == "application/octet-stream":
                    if data.startswith(b"\x89PNG"):
                        final_ct = "image/png"
                    elif data.startswith(b"\xff\xd8"):
                        final_ct = "image/jpeg"
                    elif data.startswith(b"GIF8"):
                        final_ct = "image/gif"
                    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
                        final_ct = "image/webp"
                try:
                    bin_path.write_bytes(data)
                    ct_path.write_text(final_ct, encoding="utf-8")
                except OSError:
                    pass
                return data, final_ct

    raise ValueError(f"图片加载失败 (HTTP {last_status})")


def extract_pdf_text(pdf_path: Path) -> tuple[str, int, str]:
    """Extract text with page markers, page count, and best-guess title from a PDF."""
    doc = pymupdf.open(str(pdf_path))
    pages_text: list[str] = []
    meta_title = (doc.metadata or {}).get("title", "") or ""
    first_page_lines: list[str] = []

    for idx, page in enumerate(doc, start=1):
        txt = page.get_text("text").strip()
        if idx == 1 and txt:
            first_page_lines = [line.strip() for line in txt.splitlines() if line.strip()]
        pages_text.append(f"--- Page {idx} ---\n{txt}")

    page_count = len(doc)
    doc.close()

    title = meta_title.strip()
    if not title or len(title) < 3 or title.lower().startswith(("microsoft word", "untitled", "arxiv:")):
        if first_page_lines:
            for line in first_page_lines[:6]:
                if len(line) >= 6 and not line.lower().startswith(("arxiv:", "preprint", "published as")):
                    title = line[:160]
                    break

    full_text = "\n\n".join(pages_text).strip()
    return full_text, page_count, title


def _parse_html_content(html: str, source_url: str | None = None, fallback_title: str = "网页文章") -> tuple[str, str]:
    """Extract (title, clean_markdown_or_text) from arbitrary HTML without failing."""
    soup = BeautifulSoup(html, "html.parser")
    page_title = ""
    if soup.title and soup.title.string:
        page_title = soup.title.string.strip()
    if not page_title:
        og = soup.find("meta", attrs={"property": "og:title"})
        if og and og.get("content"):
            page_title = str(og["content"]).strip()
    if not page_title:
        h1 = soup.find("h1")
        if h1:
            page_title = h1.get_text(" ", strip=True)

    extracted_md: str | None = None
    try:
        extracted_md = trafilatura.extract(
            html,
            url=source_url,
            output_format="markdown",
            include_links=True,
            include_tables=True,
            include_formatting=True,
        )
    except Exception as exc:
        logger.warning("trafilatura extraction failed, falling back to BeautifulSoup: %s", exc)

    if not extracted_md or len(extracted_md.strip()) < 80:
        soup_copy = BeautifulSoup(html, "html.parser")
        for tag in soup_copy(["script", "style", "noscript", "svg", "iframe"]):
            tag.decompose()
        main_el = soup_copy.find("article") or soup_copy.find("main") or soup_copy.body or soup_copy
        lines = [line.strip() for line in main_el.get_text("\n").splitlines() if line.strip()]
        bs_text = "\n\n".join(lines)
        if not extracted_md or len(bs_text) > len(extracted_md.strip()):
            extracted_md = bs_text

    final_title = (page_title or fallback_title)[:200]
    final_text = (extracted_md or "").strip() or "(该网页未能提取到正文文本，可能是纯前端动态渲染或需要登录的页面)"
    return final_title, final_text


def save_uploaded_pdf(content: bytes, original_filename: str) -> dict[str, Any]:
    doc_id = str(uuid.uuid4())
    pdf_filename = f"{doc_id}.pdf"
    pdf_path = PDF_DIR / pdf_filename
    pdf_path.write_bytes(content)

    extracted_text, page_count, guessed_title = extract_pdf_text(pdf_path)
    fallback_title = Path(original_filename).stem if original_filename else "未命名论文"
    title = guessed_title or fallback_title

    return {
        "doc_id": doc_id,
        "title": title,
        "source_type": "pdf",
        "source_url": None,
        "pdf_filename": pdf_filename,
        "extracted_text": extracted_text or "(未能从该 PDF 中提取到可选中文本，可能为扫描版 PDF)",
        "html_content": None,
        "page_count": page_count,
    }


def save_uploaded_file(content: bytes, original_filename: str) -> dict[str, Any]:
    """Accept PDF, HTML/HTM, Markdown, or plain text files."""
    suffix = Path(original_filename or "").suffix.lower()
    if suffix == ".pdf" or _is_pdf_bytes(content):
        return save_uploaded_pdf(content, original_filename)

    text_raw = content.decode("utf-8", errors="replace")
    fallback_title = Path(original_filename).stem if original_filename else "导入文档"

    doc_id = str(uuid.uuid4())
    is_html = suffix in (".html", ".htm") or "<html" in text_raw[:500].lower() or "<body" in text_raw[:2000].lower()
    if is_html:
        title, extracted = _parse_html_content(text_raw, fallback_title=fallback_title)
        save_cached_webpage(doc_id, text_raw, source_url=None)
    else:
        title = fallback_title
        extracted = text_raw.strip() or "(文件内容为空)"

    return {
        "doc_id": doc_id,
        "title": title,
        "source_type": "url",
        "source_url": None,
        "pdf_filename": None,
        "extracted_text": extracted,
        "html_content": extracted,
        "page_count": 0,
    }


def ingest_raw_text(content: str, title: str = "") -> dict[str, Any]:
    raw = content.strip()
    is_html = bool(re.search(r"<(html|body|article|div|p|h1)\b", raw[:1000], re.IGNORECASE))
    if is_html:
        parsed_title, extracted = _parse_html_content(raw, fallback_title=title.strip() or "粘贴的网页内容")
        final_title = title.strip() or parsed_title
    else:
        extracted = raw
        first_line = next((l.strip("# ").strip() for l in raw.splitlines() if l.strip()), "")
        final_title = title.strip() or (first_line[:80] if first_line else "粘贴的文本内容")

    return {
        "doc_id": str(uuid.uuid4()),
        "title": final_title[:200],
        "source_type": "url",
        "source_url": None,
        "pdf_filename": None,
        "extracted_text": extracted,
        "html_content": extracted,
        "page_count": 0,
    }


def _maybe_arxiv_pdf_url(url: str) -> str | None:
    """Only upgrade arxiv.org/abs/<id> to direct PDF; preserve explicit arxiv.org/html/<id> as HTML."""
    m = re.search(
        r"arxiv\.org/abs/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z\-]+(?:\.[A-Z]{2})?/\d{7}(?:v\d+)?)",
        url,
    )
    if m:
        return f"https://arxiv.org/pdf/{m.group(1)}.pdf"
    if re.search(r"arxiv\.org/pdf/", url) and not url.lower().endswith(".pdf"):
        return f"{url}.pdf"
    return None


async def _fetch_via_curl(url: str) -> tuple[bytes, str, str]:
    """Fallback fetcher using macOS system curl (HTTP/2 + native TLS fingerprint)."""
    proc = await asyncio.create_subprocess_exec(
        "curl",
        "-fsSL",
        "--compressed",
        "--max-time",
        "35",
        "-A",
        BROWSER_HEADERS["User-Agent"],
        "-H",
        f"Accept: {BROWSER_HEADERS['Accept']}",
        "-H",
        f"Accept-Language: {BROWSER_HEADERS['Accept-Language']}",
        "-w",
        "\n__CT__:%{content_type}\n__URL__:%{url_effective}",
        url,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        err = stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"curl 请求失败: {err or proc.returncode}")

    marker = b"\n__CT__:"
    idx = stdout.rfind(marker)
    if idx != -1:
        body = stdout[:idx]
        trailer = stdout[idx + len(marker) :].decode("utf-8", errors="replace")
        ct, _, effective_url = trailer.partition("\n__URL__:")
        ct = ct.strip().lower()
        effective_url = effective_url.strip() or url
    else:
        body = stdout
        ct = ""
        effective_url = url
    return body, ct, effective_url


async def _fetch_url_bytes(url: str) -> tuple[bytes, str, str, str]:
    """Fetch URL bytes with resilient retries (httpx -> SSL fallback -> system curl fallback)."""
    last_err: Exception | None = None

    for verify in (True, False):
        try:
            async with httpx.AsyncClient(
                follow_redirects=True,
                timeout=35.0,
                headers=BROWSER_HEADERS,
                verify=verify,
            ) as client:
                resp = await client.get(url)
                if resp.status_code in (401, 403, 406, 429):
                    last_err = RuntimeError(f"目标站点拒绝访问 (HTTP {resp.status_code})")
                    break  # Jump to curl fallback
                resp.raise_for_status()
                return resp.content, resp.headers.get("content-type", "").lower(), resp.encoding or "utf-8", str(resp.url)
        except httpx.ConnectError as exc:
            last_err = exc
            if verify:
                continue
        except Exception as exc:
            last_err = exc
            break

    # Fallback to system curl (handles HTTP/2 & TLS fingerprinting differently)
    try:
        body, ct, effective_url = await _fetch_via_curl(url)
        return body, ct, "utf-8", effective_url
    except Exception as curl_exc:
        logger.warning("Both httpx (%s) and curl (%s) failed for %s", last_err, curl_exc, url)
        raise RuntimeError(
            f"{last_err or curl_exc}（网页跳转可能受限；请更换网页来源、提供 PDF，或在浏览器保存 HTML 后导入）"
        )


def _looks_like_access_block(title: str, extracted: str) -> bool:
    """Recognize explicit short access gates, not ordinary articles mentioning login."""
    heading = ' '.join((title or '').lower().split())
    text = ' '.join((extracted or '').lower().split())
    title_markers = ('access denied', 'access restricted', 'just a moment', 'sign in to continue', '403 forbidden', 'checking your browser')
    text_markers = ('you have been blocked', 'enable javascript and cookies to continue', 'access to this page has been denied', 'sign in to access this content')
    return any(marker in heading for marker in title_markers) or (len(text) < 2500 and any(marker in text for marker in text_markers))


async def ingest_url(raw_input: str) -> dict[str, Any]:
    clean_url = raw_input.strip().strip('"').strip("'")

    # Extract embedded http(s) URL if user pasted a title + URL together
    if not clean_url.startswith(("http://", "https://", "file://", "/")):
        match = re.search(r"https?://\S+", clean_url)
        if match:
            clean_url = match.group(0)

    # Support local file paths or file:// URLs (e.g. saved .html or .pdf)
    if clean_url.startswith("file://") or clean_url.startswith("/"):
        local_path = Path(unquote(urlparse(clean_url).path if clean_url.startswith("file://") else clean_url))
        if not local_path.exists() or not local_path.is_file():
            raise RuntimeError(f"找不到本地文件：{local_path}")
        return save_uploaded_file(local_path.read_bytes(), local_path.name)

    if not clean_url.startswith(("http://", "https://")):
        clean_url = "https://" + clean_url

    arxiv_pdf = _maybe_arxiv_pdf_url(clean_url)
    content: bytes
    content_type: str
    encoding: str
    effective_url: str

    if arxiv_pdf:
        try:
            content, content_type, encoding, effective_url = await _fetch_url_bytes(arxiv_pdf)
            if not _is_pdf_bytes(content):
                # Fallback to original URL if arXiv PDF endpoint didn't return PDF bytes
                content, content_type, encoding, effective_url = await _fetch_url_bytes(clean_url)
        except Exception:
            content, content_type, encoding, effective_url = await _fetch_url_bytes(clean_url)
    else:
        content, content_type, encoding, effective_url = await _fetch_url_bytes(clean_url)

    # Keep the final URL so relative webpage assets resolve after redirects.
    clean_url = effective_url

    # Only treat as PDF if actual bytes are a valid PDF!
    if _is_pdf_bytes(content):
        doc_id = str(uuid.uuid4())
        pdf_filename = f"{doc_id}.pdf"
        pdf_path = PDF_DIR / pdf_filename
        pdf_path.write_bytes(content)
        extracted_text, page_count, guessed_title = extract_pdf_text(pdf_path)
        parsed = urlparse(clean_url)
        fallback_title = Path(parsed.path).stem or parsed.netloc
        return {
            "doc_id": doc_id,
            "title": guessed_title or fallback_title,
            "source_type": "pdf",
            "source_url": clean_url,
            "pdf_filename": pdf_filename,
            "extracted_text": extracted_text or "(未能从该 PDF 中提取到文本)",
            "html_content": None,
            "page_count": page_count,
        }

    # Decode HTML / plain text webpage
    try:
        html = content.decode(encoding or "utf-8", errors="replace")
    except LookupError:
        html = content.decode("utf-8", errors="replace")

    doc_id = str(uuid.uuid4())
    parsed = urlparse(clean_url)
    fallback_title = parsed.netloc or "网页文章"
    if "text/plain" in content_type or "text/markdown" in content_type:
        title = Path(parsed.path).name or fallback_title
        extracted_md = html.strip()
    else:
        title, extracted_md = _parse_html_content(html, source_url=clean_url, fallback_title=fallback_title)
        used_chrome = False
        if _looks_like_spa_shell(extracted_md):
            rendered_html = await _render_url_via_chrome(clean_url)
            if rendered_html:
                r_title, r_extracted = _parse_html_content(
                    rendered_html, source_url=clean_url, fallback_title=title or fallback_title
                )
                if len(r_extracted) > len(extracted_md):
                    html = rendered_html
                    title = r_title or title
                    extracted_md = r_extracted
                    used_chrome = True
        if _looks_like_access_block(title, extracted_md):
            raise RuntimeError('论文链接跳转后的页面要求登录或拒绝访问，请更换网页来源或提供 PDF。')
        save_cached_webpage(doc_id, html, source_url=clean_url, strip_scripts=used_chrome)

    return {
        "doc_id": doc_id,
        "title": title,
        "source_type": "url",
        "source_url": clean_url,
        "pdf_filename": None,
        "extracted_text": extracted_md,
        "html_content": extracted_md,
        "page_count": 0,
    }
