"""Conservative identity checks: uncertain is never silently treated as a match."""
from __future__ import annotations
import re
import unicodedata
from difflib import SequenceMatcher

DOI = re.compile(r'(?i)\b10\.\d{4,9}/[-._;()/:A-Z0-9]+')


def normalize_doi(value: str | None) -> str | None:
    match = DOI.search(value or '')
    return match.group(0).rstrip('.,;)]}').casefold() if match else None


def normalize_title(value: str | None) -> str:
    text = unicodedata.normalize('NFKC', value or '').casefold()
    return ' '.join(re.findall(r'[^\W_]+', text, flags=re.UNICODE))


def locate_numbered_reference(paper_text: str, selected_text: str) -> str | None:
    """Only resolve a single unambiguous [n] against a bibliography-style line."""
    numbers = set(re.findall(r'\[(\d{1,4})\]', selected_text))
    if len(numbers) != 1:
        return None
    number = re.escape(next(iter(numbers)))
    references = re.split(r'(?im)^\s*(?:references|bibliography|参考文献)\s*$', paper_text)
    if len(references) < 2:
        return None
    bibliography = references[-1]
    found = re.findall(rf'(?m)^\s*\[{number}\]\s*(.*?)(?=\n\s*\[\d+\]\s|\Z)', bibliography, re.S)
    return ' '.join(found[0].split()) if len(found) == 1 else None



def compare(expected_doi: str = '', expected_title: str = '', candidate_doi: str = '', candidate_title: str = '') -> dict:
    """Compare independently sourced identifiers/titles; no fuzzy match is a proof."""
    expected_id, candidate_id = normalize_doi(expected_doi), normalize_doi(candidate_doi)
    expected_name, candidate_name = normalize_title(expected_title), normalize_title(candidate_title)
    if expected_id and candidate_id:
        if expected_id == candidate_id:
            return {'status': 'match', 'evidence': 'doi', 'expected': expected_id, 'candidate': candidate_id}
        return {'status': 'mismatch', 'evidence': 'doi', 'expected': expected_id, 'candidate': candidate_id}
    if expected_name and candidate_name and len(expected_name) >= 12 and len(candidate_name) >= 12:
        if expected_name == candidate_name:
            return {'status': 'probable_match', 'evidence': 'title', 'expected': expected_title, 'candidate': candidate_title}
        # Title variants, subtitles and preprints may differ: do not assert mismatch.
        ratio = round(SequenceMatcher(None, expected_name, candidate_name).ratio(), 2)
        return {'status': 'possible_mismatch' if ratio < 0.5 else 'uncertain', 'evidence': 'title', 'expected': expected_title, 'candidate': candidate_title, 'similarity': ratio}
    return {'status': 'uncertain', 'evidence': 'insufficient', 'expected': expected_doi or expected_title, 'candidate': candidate_doi or candidate_title}


def inspect_pdf(data: bytes) -> dict:
    """Read identifying clues without creating a document or assuming clues are correct."""
    import pymupdf
    if not data.startswith(b'%PDF-'):
        raise ValueError('请提供有效的 PDF 文件')
    try:
        with pymupdf.open(stream=data, filetype='pdf') as document:
            if document.page_count < 1:
                raise ValueError('PDF 没有页面')
            title = str((document.metadata or {}).get('title') or '').strip()
            page = document[0].get_text('text')[:12000]
            lines = [line.strip() for line in page.splitlines() if line.strip()]
            candidates = []
            if len(title) >= 6 and not title.casefold().startswith(('untitled', 'microsoft word', 'arxiv:')):
                candidates.append({'value': title[:300], 'source': 'pdf_metadata'})
            for line in lines[:8]:
                if len(line) >= 12 and not line.casefold().startswith(('arxiv:', 'preprint', 'published as')):
                    if not any(normalize_title(c['value']) == normalize_title(line) for c in candidates):
                        candidates.append({'value': line[:300], 'source': 'first_page'})
                    break
            identifiers = list(dict.fromkeys(filter(None, (normalize_doi(m.group()) for m in DOI.finditer(page)))))
            return {'titles': candidates, 'first_page_dois': identifiers[:10], 'page_count': document.page_count}
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError('无法读取 PDF 内容') from exc
