import asyncio
import httpx
import pytest
from app import citation_search


def test_crossref_results_are_labelled_and_cleaned(monkeypatch):
    def handler(request):
        assert request.url.host == 'api.crossref.org'
        assert request.url.params['query.bibliographic'] == 'Example article 2020'
        return httpx.Response(200, json={'message':{'items':[{'title':['A <i>sample</i> title'],'DOI':'10.1234/example','author':[{'given':'A','family':'Reader'}],'published':{'date-parts':[[2020]]}}]}})
    real = httpx.AsyncClient
    monkeypatch.setattr(citation_search.httpx, 'AsyncClient', lambda **kwargs: real(transport=httpx.MockTransport(handler), **kwargs))
    results = asyncio.run(citation_search.search('Example article 2020'))
    assert results == [{'title':'A sample title','authors':['A Reader'],'year':2020,'doi':'10.1234/example','url':'https://doi.org/10.1234/example'}]


def test_citation_number_is_not_treated_as_a_match():
    with pytest.raises(ValueError):
        asyncio.run(citation_search.search('[1]'))
