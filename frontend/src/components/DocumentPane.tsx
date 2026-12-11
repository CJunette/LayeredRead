import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ExternalLink, FileText, FileUp, Globe, Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { DocumentFull, PdfRect, PendingBranchSelection, TreeNode } from '../types';
import { MarkdownContent, type NoteCitationWithTitle } from './MarkdownContent';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfPageViewProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  highlights: TreeNode[];
  noteCitations: NoteCitationWithTitle[];
  focusedNodeId: string | null;
  activeCitationId: string | null;
  onSelectPdfText: (selection: Omit<PendingBranchSelection, 'parentNodeId'>) => void;
  onClickBranch: (nodeId: string) => void;
  onClickNoteCitation: (noteId: string, citationId: string) => void;
  registerPageRef: (page: number, el: HTMLDivElement | null) => void;
  onNavigatePdf: (destination: string | unknown[]) => void;
}

const PdfPageView: React.FC<PdfPageViewProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  highlights,
  noteCitations,
  focusedNodeId,
  activeCitationId,
  onSelectPdfText,
  onClickBranch,
  onClickNoteCitation,
  registerPageRef,
  onNavigatePdf,
}) => {
  const { t } = useI18n();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [links, setLinks] = useState<Array<{ rect: number[]; url?: string; dest?: string | unknown[] }>>([]);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 600, height: 800 });

  useEffect(() => {
    registerPageRef(pageNumber, wrapperRef.current);
    return () => registerPageRef(pageNumber, null);
  }, [pageNumber, registerPageRef]);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function render() {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;

      const viewport = page.getViewport({ scale });
      setSize({ width: viewport.width, height: viewport.height });
      // PDF.js renders selectable text separately from link annotations.
      try {
        const annotations = await page.getAnnotations({ intent: 'display' });
        if (cancelled) return;
        setLinks(annotations.filter((a) => a.subtype === 'Link' && (a.url || a.dest)).map((a) => ({
          rect: viewport.convertToViewportRectangle(a.rect), url: a.url, dest: a.dest,
        })));
      } catch { setLinks([]); }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({ canvasContext: ctx, viewport });
      try {
        await renderTask.promise;
      } catch {
        return;
      }

      if (cancelled) return;
      const textLayerDiv = textLayerRef.current;
      if (!textLayerDiv) return;
      textLayerDiv.innerHTML = '';
      textLayerDiv.style.setProperty('--scale-factor', String(scale));

      try {
        const textContent = await page.getTextContent();
        if (cancelled) return;
        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerDiv,
          viewport,
        });
        await textLayer.render();
      } catch {
        // TextLayer optional failure shouldn't break canvas rendering
      }
    }

    render();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  const handleMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (text.length < 2) return;

    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const range = sel.getRangeAt(0);
    if (!wrapper.contains(range.commonAncestorContainer)) return;

    const wrapRect = wrapper.getBoundingClientRect();
    const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
    if (!clientRects.length) return;

    const normalizedRects: PdfRect[] = clientRects.map((r) => ({
      x: Math.max(0, (r.left - wrapRect.left) / wrapRect.width),
      y: Math.max(0, (r.top - wrapRect.top) / wrapRect.height),
      w: Math.min(1, r.width / wrapRect.width),
      h: Math.min(1, r.height / wrapRect.height),
    }));

    const firstRect = clientRects[0];
    onSelectPdfText({
      sourceKind: 'pdf',
      quoteText: text,
      quoteMeta: { page: pageNumber, rects: normalizedRects },
      anchorX: firstRect.left + firstRect.width / 2,
      anchorY: firstRect.top,
    });
  };

  return (
    <div
      ref={wrapperRef}
      className="pdf-page-wrapper"
      style={{ width: size.width, height: size.height }}
      onMouseUp={handleMouseUp}
    >
      <span className="pdf-page-num">P.{pageNumber}</span>
      <canvas ref={canvasRef} />
      <div ref={textLayerRef} className="pdf-text-layer" />
      <div className="pdf-links-layer">
        {links.map((link, index) => {
          const [x1, y1, x2, y2] = link.rect;
          const safeUrl = link.url && /^https?:\/\//i.test(link.url) ? link.url : undefined;
          if (!safeUrl && !link.dest) return null;
          return <a key={index} className="pdf-link" href={safeUrl || '#'} target={safeUrl ? '_blank' : undefined}
            rel={safeUrl ? 'noopener noreferrer' : undefined} title={safeUrl || 'Go to reference'}
            style={{ left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }}
            onClick={(e) => { e.stopPropagation(); if (!safeUrl && link.dest) { e.preventDefault(); onNavigatePdf(link.dest); } }} />;
        })}
      </div>
      <div className="pdf-highlights-layer">
        {highlights.map((node) =>
          (node.quote_meta?.rects || []).map((rect, idx) => (
            <div
              key={`${node.id}-${idx}`}
              className={`pdf-highlight-rect ${focusedNodeId === node.id ? 'focused' : ''}`}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.w * 100}%`,
                height: `${rect.h * 100}%`,
              }}
              title={t.pdfHighlightTip(node.depth, node.title)}
              onClick={(e) => {
                e.stopPropagation();
                onClickBranch(node.id);
              }}
            />
          ))
        )}
        {noteCitations.map((cit) =>
          (cit.quote_meta?.rects || []).map((rect, idx) => (
            <div
              key={`cit-${cit.id}-${idx}`}
              className={`pdf-highlight-rect note-cit ${activeCitationId === cit.id ? 'focused' : ''}`}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.w * 100}%`,
                height: `${rect.h * 100}%`,
              }}
              title={t.noteHighlightTip(cit.noteTitle)}
              onClick={(e) => {
                e.stopPropagation();
                onClickNoteCitation(cit.note_id, cit.id);
              }}
            />
          ))
        )}
      </div>
    </div>
  );
};

interface DocumentPaneProps {
  document: DocumentFull;
  pdfBranches: TreeNode[];
  pdfNoteCitations: NoteCitationWithTitle[];
  focusedNodeId: string | null;
  activeCitationId: string | null;
  jumpToPage: { page: number; seq: number } | null;
  jumpToReference: { number: string; seq: number } | null;
  onSelectPdfText: (selection: Omit<PendingBranchSelection, 'parentNodeId'>) => void;
  onClickBranch: (nodeId: string) => void;
  onClickNoteCitation: (noteId: string, citationId: string) => void;
  onAttachPdf?: (file: File) => Promise<void>;
}

export const DocumentPane: React.FC<DocumentPaneProps> = ({
  document,
  pdfBranches,
  pdfNoteCitations,
  focusedNodeId,
  activeCitationId,
  jumpToPage,
  jumpToReference,
  onSelectPdfText,
  onClickBranch,
  onClickNoteCitation,
  onAttachPdf,
}) => {
  const { t, lang } = useI18n();
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [scale, setScale] = useState<number>(1.15);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState<boolean>(false);
  const [attachingPdf, setAttachingPdf] = useState<boolean>(false);
  const [fallbackNotice, setFallbackNotice] = useState(false);
  const [referenceJumpMessage, setReferenceJumpMessage] = useState('');
  const articleRef = useRef<HTMLElement>(null);
  const webpageFrameRef = useRef<HTMLIFrameElement>(null);
  const userChoseViewRef = useRef(false);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const [webViewMode, setWebViewMode] = useState<'webpage' | 'extracted'>(
    document.source_url ? 'webpage' : 'extracted'
  );
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    setWebViewMode(document.source_url ? 'webpage' : 'extracted');
    userChoseViewRef.current = false;
    setFallbackNotice(false);
  }, [document.id, document.source_url]);

  useEffect(() => {
    if (document.source_type !== 'url' || !document.source_url || webViewMode !== 'webpage' || (document.html_content || '').length < 200) return;
    // Some cached sites lose their responsive navigation styles and render a huge
    // header before the article. Prefer extracted text, while leaving original view available.
    let attempts = 0;
    const timer = window.setInterval(() => {
      if (userChoseViewRef.current || ++attempts > 12) { window.clearInterval(timer); return; }
      if (attempts < 4) return; // Allow page styles to load before judging the layout.
      try {
        const frame = webpageFrameRef.current;
        const frameDoc = frame?.contentDocument;
        const frameWindow = frame?.contentWindow;
        const header = frameDoc?.querySelector('header');
        const main = frameDoc?.querySelector('main, [role="main"], article');
        if (!header || !main || !frameWindow || !frameDoc?.body) return;
        const headerRect = header.getBoundingClientRect();
        const mainRect = main.getBoundingClientRect();
        if (headerRect.height > Math.max(900, frameWindow.innerHeight * 1.5) && mainRect.top > frameWindow.innerHeight && (main.textContent || '').trim().length > 500) {
          setFallbackNotice(true);
          setWebViewMode('extracted');
          window.clearInterval(timer);
        }
      } catch { /* Cross-origin or not yet loaded; keep the original view. */ }
    }, 500);
    return () => window.clearInterval(timer);
  }, [document.id, document.source_type, document.source_url, document.html_content, webViewMode]);

  const registerPageRef = useMemo(
    () => (page: number, el: HTMLDivElement | null) => {
      if (el) pageRefs.current.set(page, el);
      else pageRefs.current.delete(page);
    },
    []
  );

  useEffect(() => {
    if (document.source_type !== 'pdf' || !document.pdf_filename) {
      setPdfDoc(null);
      setNumPages(0);
      setLoadingPdf(false);
      setPdfError(null);
      return;
    }

    let cancelled = false;
    setLoadingPdf(true);
    setPdfError(null);

    const loadingTask = pdfjsLib.getDocument(api.pdfUrl(document.id));
    loadingTask.promise
      .then((loaded) => {
        if (cancelled) {
          loaded.destroy();
          return;
        }
        setPdfDoc(loaded);
        setNumPages(loaded.numPages);
      })
      .catch((err) => {
        if (!cancelled) {
          setPdfError(t.pdfLoadFailed(err?.message || String(err)));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPdf(false);
      });

    return () => {
      cancelled = true;
      loadingTask.destroy().catch(() => {});
    };
  }, [document.id, document.source_type, document.pdf_filename]);

  useEffect(() => {
    if (!jumpToPage) return;
    const el = pageRefs.current.get(jumpToPage.page);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [jumpToPage]);

  useEffect(() => {
    if (!jumpToReference) return;
    let cancelled = false;
    const number = jumpToReference.number;
    setReferenceJumpMessage('');
    const run = async () => {
      let target: Element | null = null;
      if (document.source_type === 'pdf' && pdfDoc) {
        const linePattern = new RegExp(`^\\s*(?:\\[${number}\\]|${number}[.)])\\s+`);
        let foundPage = 0;
        // Search from the back, where reference lists normally occur.
        for (let page = pdfDoc.numPages; page >= 1; page--) {
          const content = await (await pdfDoc.getPage(page)).getTextContent();
          if (cancelled) return;
          const lines = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').split('\n');
          if (lines.some(line => linePattern.test(line))) { foundPage = page; break; }
        }
        if (foundPage) {
          const wrapper = pageRefs.current.get(foundPage);
          target = Array.from(wrapper?.querySelectorAll('.pdf-text-layer span') || []).find(el => new RegExp(`^\\s*(?:\\[${number}\\]|${number}[.)])`).test(el.textContent || '')) || wrapper || null;
        }
      } else {
        const root = webViewMode === 'webpage' ? webpageFrameRef.current?.contentDocument?.body : articleRef.current;
        if (root) {
          // Only use lists under an explicit references heading; never guess from a body citation.
          const headings = Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6'));
          const heading = headings.find(el => /^(references|bibliography|参考文献)\s*$/i.test((el.textContent || '').trim()));
          if (heading) {
            let cursor: Element | null = heading;
            for (let i = 0; i < 12 && cursor && !target; i++, cursor = cursor.nextElementSibling) {
              const list: HTMLOListElement | null = cursor.matches('ol') ? cursor as HTMLOListElement : cursor.querySelector('ol');
              if (!list) continue;
              const start = Number(list.getAttribute('start') || '1');
              const entries = Array.from(list.children).filter(el => el.tagName === 'LI');
              target = entries[Number(number) - start] || null;
            }
          }
        }
      }
      if (cancelled) return;
      if (target) {
        target.scrollIntoView({behavior:'smooth', block:'center'});
        target.classList.add('source-reference-flash');
        window.setTimeout(() => target?.classList.remove('source-reference-flash'), 2500);
      } else {
        setReferenceJumpMessage(lang === 'zh' ? `未能在原文中定位参考文献 [${number}]；请检查编号或手动查找。` : `Could not locate reference [${number}] in the source; check the number or find it manually.`);
      }
    };
    run().catch(() => { if (!cancelled) setReferenceJumpMessage(lang === 'zh' ? `未能定位参考文献 [${number}]。` : `Could not locate reference [${number}].`); });
    return () => { cancelled = true; };
  }, [jumpToReference, document.id, document.source_type, pdfDoc, webViewMode, lang]);

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, TreeNode[]>();
    for (const node of pdfBranches) {
      const page = node.quote_meta?.page;
      if (page) {
        const list = map.get(page) || [];
        list.push(node);
        map.set(page, list);
      }
    }
    return map;
  }, [pdfBranches]);

  const noteCitationsByPage = useMemo(() => {
    const map = new Map<number, NoteCitationWithTitle[]>();
    for (const cit of pdfNoteCitations) {
      const page = cit.quote_meta?.page;
      if (page) {
        const list = map.get(page) || [];
        list.push(cit);
        map.set(page, list);
      }
    }
    return map;
  }, [pdfNoteCitations]);

  return (
    <section className="pane doc-pane">
      <div className="pane-header">
        <div className="pane-title">
          {document.source_type === 'pdf' ? <FileText size={15} /> : <Globe size={15} />}
          <span className="pane-title-text" title={document.title}>
            {document.title}
          </span>
        </div>

        {document.source_type === 'pdf' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)', marginRight: 4 }}>
              {t.pagesCount(numPages || document.page_count)}
              {pdfBranches.length > 0 ? ` · ${t.annotationsCount(pdfBranches.length)}` : ''}
            </span>
            <button
              className="btn btn-icon btn-ghost"
              title={t.zoomOut}
              onClick={() => setScale((s) => Math.max(0.65, Number((s - 0.15).toFixed(2))))}
            >
              <ZoomOut size={14} />
            </button>
            <span style={{ fontSize: 11.5, minWidth: 38, textAlign: 'center', color: 'var(--text-secondary)' }}>
              {Math.round(scale * 100)}%
            </span>
            <button
              className="btn btn-icon btn-ghost"
              title={t.zoomIn}
              onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
            >
              <ZoomIn size={14} />
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {document.source_url && (
              <>
                <div className="mini-seg">
                  <button
                    type="button"
                    className={`mini-seg-btn ${webViewMode === 'webpage' ? 'active' : ''}`}
                    onClick={() => { userChoseViewRef.current = true; setWebViewMode('webpage'); }}
                  >
                    {t.originalWebpage}
                  </button>
                  <button
                    type="button"
                    className={`mini-seg-btn ${webViewMode === 'extracted' ? 'active' : ''}`}
                    onClick={() => { userChoseViewRef.current = true; setWebViewMode('extracted'); }}
                  >
                    {t.extractedText}
                  </button>
                </div>
                <a
                  href={document.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-icon btn-ghost"
                  title={t.openInNewTab}
                >
                  <ExternalLink size={13} />
                </a>
              </>
            )}
            {!document.source_url && (
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{t.importedTextBadge}</span>
            )}
          </div>
        )}
      </div>

      {referenceJumpMessage && <div className="reference-jump-message" role="status">{referenceJumpMessage}</div>}
      {document.source_type === 'url' && document.source_url && webViewMode === 'webpage' ? (
        <div className="web-iframe-wrap">
          <iframe
            ref={webpageFrameRef}
            key={document.id}
            className="web-iframe"
            src={api.webpageUrl(document.id)}
            title={document.title}
            sandbox="allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms"
            onLoad={(event) => {
              const frameDoc = event.currentTarget.contentDocument;
              if (!frameDoc) return;
              frameDoc.addEventListener('click', (click) => {
                const target = click.target as Element | null;
                const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
                if (!anchor) return;
                const raw = anchor.getAttribute('href') || '';
                if (raw.startsWith('#') && raw.length > 1) {
                  let id = raw.slice(1);
                  try { id = decodeURIComponent(id); } catch { /* Keep literal fragment. */ }
                  const destination = frameDoc.getElementById(id) || frameDoc.getElementsByName(id)[0];
                  if (destination) { click.preventDefault(); destination.scrollIntoView({ behavior: 'smooth' }); }
                  return;
                }
                if (/^https?:\/\//i.test(anchor.href)) {
                  anchor.target = '_blank';
                  anchor.rel = 'noopener noreferrer';
                }
              }, true);
            }}
          />
        </div>
      ) : (
        <div className="doc-scroll">
          {document.source_type === 'pdf' ? (
            !document.pdf_filename ? (
              <div className="empty-state" style={{ maxWidth: 380, margin: '40px auto' }}>
                <div className="empty-icon">
                  <FileUp size={24} />
                </div>
                <div style={{ fontWeight: 650, fontSize: 15, color: 'var(--text-main)' }}>
                  {t.pdfMissingTitle}
                </div>
                <div style={{ fontSize: 12.5, lineHeight: 1.65, color: 'var(--text-secondary)' }}>
                  {t.pdfMissingDesc}
                </div>
                {onAttachPdf && (
                  <>
                    <input
                      ref={attachInputRef}
                      type="file"
                      accept="application/pdf,.pdf"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setAttachingPdf(true);
                        setPdfError(null);
                        try {
                          await onAttachPdf(f);
                        } catch (err) {
                          setPdfError(err instanceof Error ? err.message : 'Attach PDF failed');
                        } finally {
                          setAttachingPdf(false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ height: 36, padding: '0 16px', marginTop: 6 }}
                      disabled={attachingPdf}
                      onClick={() => attachInputRef.current?.click()}
                    >
                      {attachingPdf ? <Loader2 size={14} className="spin" /> : <FileUp size={14} />}
                      {attachingPdf ? t.attachingPdfBtn : t.attachPdfBtn}
                    </button>
                  </>
                )}
                {pdfError && <div className="error-banner" style={{ width: '100%' }}>{pdfError}</div>}
              </div>
            ) : (
              <>
                {loadingPdf && (
                  <div style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)', fontSize: 13 }}>
                    {t.renderingPdf}
                  </div>
                )}
                {pdfError && <div className="error-banner">{pdfError}</div>}
                {pdfDoc && (
                  <div className="pdf-pages">
                    {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => (
                      <PdfPageView
                        key={`${document.id}-p-${pageNum}`}
                        pdfDoc={pdfDoc}
                        pageNumber={pageNum}
                        scale={scale}
                        highlights={highlightsByPage.get(pageNum) || []}
                        noteCitations={noteCitationsByPage.get(pageNum) || []}
                        focusedNodeId={focusedNodeId}
                        activeCitationId={activeCitationId}
                        onSelectPdfText={onSelectPdfText}
                        onClickBranch={onClickBranch}
                        onClickNoteCitation={onClickNoteCitation}
                        registerPageRef={registerPageRef}
                        onNavigatePdf={async (destination) => {
                          try {
                            const resolved = typeof destination === 'string' ? await pdfDoc.getDestination(destination) : destination;
                            if (!resolved?.length) return;
                            const ref = resolved[0];
                            const index = typeof ref === 'number' ? ref : await pdfDoc.getPageIndex(ref);
                            pageRefs.current.get(index + 1)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          } catch { /* Ignore invalid PDF destinations. */ }
                        }}
                      />
                    ))}
                  </div>
                )}
              </>
            )
          ) : (
            <article ref={articleRef} className="web-article">
              {fallbackNotice && webViewMode === 'extracted' && <div className="web-layout-notice" role="status">{lang === 'zh' ? '原网页的导航显示异常，已切换到提取正文。可在上方切回原网页。' : 'The original page navigation did not render correctly, so extracted text is shown. You can switch back above.'}</div>}
              {document.source_url && (
                <a
                  className="web-source-link"
                  href={document.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={13} />
                  {document.source_url}
                </a>
              )}
              <MarkdownContent
                content={document.html_content || t.noBodyContent}
                imageReferer={document.source_url}
              />
            </article>
          )}
        </div>
      )}
    </section>
  );
};
