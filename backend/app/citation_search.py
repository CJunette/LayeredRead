"""Explicit citation metadata lookup; search results always require user verification."""
from html import unescape
import re
import httpx


def _plain(value):
    return unescape(re.sub(r'<[^>]*>', '', value or '')).strip()


async def search(query: str) -> list[dict]:
    query = ' '.join(query.split())[:500]
    if len(query) < 4:
        raise ValueError('请提供标题、作者、DOI 或完整参考文献；单独的编号通常无法确定论文')
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        response = await client.get('https://api.crossref.org/works', params={'query.bibliographic':query, 'rows':5}, headers={'User-Agent':'LayeredRead/1.0 (citation metadata lookup)'})
        response.raise_for_status()
        data = response.json()
    results = []
    for item in data.get('message', {}).get('items', []):
        doi = item.get('DOI') or ''
        titles = item.get('title') or []
        if not titles or not re.fullmatch(r'10\.\d{4,9}/\S+', doi, re.IGNORECASE):
            continue
        authors = [' '.join(filter(None, (a.get('given'), a.get('family')))) for a in item.get('author', [])[:5]]
        date = item.get('published', {}).get('date-parts', [[]])
        year = date[0][0] if date and date[0] else None
        results.append({'title':_plain(titles[0]), 'authors':authors, 'year':year, 'doi':doi, 'url':'https://doi.org/'+doi})
    return results
