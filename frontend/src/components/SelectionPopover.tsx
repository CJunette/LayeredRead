import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { ChevronDown, CornerDownRight, GripHorizontal, Plus, StickyNote, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { api } from '../api';
import type { DocumentNote, PendingBranchSelection } from '../types';
import { MarkdownContent } from './MarkdownContent';

type CitationCandidate = { key:number; reference:string; url:string; file:File|null; libraryId:string; paper:{id:string;title:string;libraryId:string}|null; error:string; lookup?:'pending'|'found'|'missing'; citationIndex?:string };

function referenceDoiUrl(reference: string): string {
  const matches = reference.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi) || [];
  const dois = [...new Set(matches.map(value => value.replace(/[.,;:]+$/, '').replace(/\)+$/, m => m.length > (value.match(/\(/g) || []).length ? '' : m).toLowerCase()))];
  return dois.length === 1 ? `https://doi.org/${dois[0]}` : '';
}

type CitationNode = { type: string; value?: string; url?: string; children?: CitationNode[] };
function citationLinks() {
  return (tree: CitationNode) => {
    const visit = (node: CitationNode) => {
      if (!node.children || ['link', 'linkReference', 'code', 'inlineCode', 'math', 'inlineMath'].includes(node.type)) return;
      node.children = node.children.flatMap(child => {
        if (child.type !== 'text' || !child.value) { visit(child); return [child]; }
        const output: CitationNode[] = [];
        const expression = /\[((?:\d{1,4}\s*[,，;；]\s*)*\d{1,4})\]/g;
        let last = 0;
        for (const match of child.value.matchAll(expression)) {
          const index = match.index || 0;
          if (index > last) output.push({type:'text', value:child.value.slice(last, index)});
          output.push({type:'text', value:'['});
          const parts = match[1].split(/(\s*[,，;；]\s*)/);
          parts.forEach(part => output.push(/^\d+$/.test(part) ? {type:'link', url:`#lr-citation-${part}`, children:[{type:'text', value:part}]} : {type:'text', value:part}));
          output.push({type:'text', value:']'});
          last = index + match[0].length;
        }
        if (!output.length) return [child];
        if (last < child.value.length) output.push({type:'text', value:child.value.slice(last)});
        return output;
      });
    };
    visit(tree);
  };
}

interface SelectionPopoverProps {
  selection: PendingBranchSelection;
  documentId: string;
  notes: DocumentNote[];
  onSubmitBranch: (question: string, targetDocumentIds?: string[]) => void;
  onCreateNote: (title: string) => void;
  onAppendToNote: (noteId: string) => void;
  onCancel: () => void;
  onPinChange: (pinned: boolean) => void;
  onJumpToReference: (number: string) => void;
}

export const SelectionPopover: React.FC<SelectionPopoverProps> = ({
  selection,
  documentId,
  notes,
  onSubmitBranch,
  onCreateNote,
  onAppendToNote,
  onCancel,
  onPinChange,
  onJumpToReference,
}) => {
  const { t, lang } = useI18n();
  const [citationOpen, setCitationOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [resultsKey, setResultsKey] = useState<number | null>(null);
  const [citationResults, setCitationResults] = useState<{title:string;authors:string[];year:number|null;doi:string;url:string}[]|null>(null);
  const [citationError, setCitationError] = useState('');
  const [citationBusy, setCitationBusy] = useState(false);
  const [libraries, setLibraries] = useState<{id:string;name:string;system_unfiled:boolean}[]>([]);
  const [libraryError, setLibraryError] = useState(false);
  const nextCandidateKey = useRef(1);
  const autoLookupStarted = useRef(false);
  const submittingRef = useRef(false);
  const lookupGeneration = useRef(0);
  const [candidates, setCandidates] = useState<CitationCandidate[]>([]);
  const updateCandidate = (key:number, patch:Partial<CitationCandidate>) => setCandidates(prev=>prev.map(c=>c.key===key?{...c,...patch}:c));
  const addCandidate = () => setCandidates(prev=>[...prev,{key:nextCandidateKey.current++, reference:'',url:'',file:null,libraryId:'',paper:null,error:''}]);
  const [mode, setMode] = useState<'pill' | 'branch' | 'note'>('pill');
  const [question, setQuestion] = useState('');
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [customPos, setCustomPos] = useState<{ x: number; y: number } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const lastCompositionEndRef = useRef(0);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    setMode('pill');
    setCitationOpen(false);
    setCitationResults(null);
    setPinned(false);
    onPinChange(false);
    setCitationError('');
    nextCandidateKey.current = 1;
    autoLookupStarted.current = false;
    lookupGeneration.current += 1;
    setCandidates([{key:0,reference:'',url:'',file:null,libraryId:'',paper:null,error:''}]);
    setQuestion('');
    setNewNoteTitle('');
    setCustomPos(null);
  }, [selection]);

  useEffect(() => {
    if (!citationOpen) return;
    let active = true;
    api.listLibraries().then(items => { if (active) { setLibraries(items); setLibraryError(false); } })
      .catch(() => { if (active) setLibraryError(true); });
    return () => { active = false; };
  }, [citationOpen]);

  useEffect(() => {
    if (!citationOpen || autoLookupStarted.current) return;
    autoLookupStarted.current = true;
    const numbers = [...new Set(Array.from(selection.quoteText.matchAll(/\[((?:\d{1,4}\s*[,，;；]\s*)*\d{1,4})\]/g)).flatMap(match => match[1].split(/\s*[,，;；]\s*/)))].slice(0, 20);
    if (!numbers.length) return;
    const generation = lookupGeneration.current;
    nextCandidateKey.current = numbers.length;
    setCandidates(numbers.map((number, key) => ({
      key, citationIndex: number, reference: `[${number}]`, url: '', file: null, libraryId: '', paper: null,
      error: '', lookup: 'pending' as const,
    })));
    numbers.forEach(async (number, key) => {
      const original = `[${number}]`;
      try {
        const result = await api.resolveCitation(documentId, original);
        if (generation !== lookupGeneration.current) return;
        setCandidates(previous => previous.map(candidate => candidate.key !== key || candidate.reference !== original || candidate.lookup !== 'pending'
          ? candidate
          : { ...candidate, reference: result.reference ? `${original} ${result.reference}`.slice(0, 500) : original, url: candidate.url || referenceDoiUrl(result.reference || ''), lookup: result.reference ? 'found' : 'missing' }));
      } catch {
        if (generation !== lookupGeneration.current) return;
        setCandidates(previous => previous.map(candidate => candidate.key === key && candidate.reference === original && candidate.lookup === 'pending'
          ? { ...candidate, lookup: 'missing' } : candidate));
      }
    });
  }, [citationOpen, documentId, selection]);

  useEffect(() => {
    setCustomPos(null);
    if (mode === 'branch') {
      inputRef.current?.focus();
    } else if (mode === 'note') {
      noteInputRef.current?.focus();
    }
  }, [mode]);

  useEffect(() => {
    const el = noteInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxH = 92;
    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
  }, [newNoteTitle, mode]);

  // Smooth iframe-safe dragging for the expanded branch / note popover
  useEffect(() => {
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.classList.remove('is-dragging-ui');
      document.body.style.userSelect = '';
    };

    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if ((e.buttons & 1) === 0) {
        onUp();
        return;
      }
      const w = popRef.current?.offsetWidth || 350;
      const h = popRef.current?.offsetHeight || 200;
      const maxX = Math.max(8, window.innerWidth - Math.min(w, 160));
      const maxY = Math.max(56, window.innerHeight - Math.min(h, 80));
      const nextX = Math.min(Math.max(8, drag.origX + (e.clientX - drag.startX)), maxX);
      const nextY = Math.min(Math.max(56, drag.origY + (e.clientY - drag.startY)), maxY);
      setCustomPos({ x: nextX, y: nextY });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      document.body.classList.remove('is-dragging-ui');
    };
  }, []);

  const handleHeaderMouseDown = (defaultLeft: number, defaultTop: number, e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    e.preventDefault();
    const curX = customPos ? customPos.x : defaultLeft;
    const curY = customPos ? customPos.y : defaultTop;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: curX,
      origY: curY,
    };
    document.body.classList.add('is-dragging-ui');
    document.body.style.userSelect = 'none';
  };

  useEffect(() => {
    if (mode !== 'pill') return;
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        onCancel();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [mode, onCancel]);

  useEffect(() => {
    if (mode === 'pill') return;
    const handleClickOutside = (e: MouseEvent) => {
      if (!pinned && popRef.current && !popRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || pinned) return;
      // Never close while IME is composing or right after compositionend (macOS/third-party IMEs)
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        composingRef.current ||
        Date.now() - lastCompositionEndRef.current < 300
      ) {
        return;
      }
      // Never forcibly close the popover when the user is actively typing in an input/textarea
      const targetEl = (e.target as HTMLElement | null) || (document.activeElement as HTMLElement | null);
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || targetEl?.isContentEditable) {
        return;
      }
      onCancel();
    };
    const timer = setTimeout(() => {
      window.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('keydown', handleEsc);
    }, 30);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [mode, onCancel, pinned]);

  const handleConfirmBranch = async () => {
    const q = question.trim();
    if (!q || citationBusy || submittingRef.current) return;
    const pending = candidates.filter(c => !c.paper && (c.file || c.url.trim()));
    const invalid = pending.find(c => !c.file && !/^https?:\/\//i.test(c.url.trim()));
    if (invalid) {
      updateCandidate(invalid.key, {error: lang === 'zh' ? '请输入以 http:// 或 https:// 开头的论文链接，或选择 PDF。' : 'Enter a paper URL starting with http:// or https://, or choose a PDF.'});
      setCitationOpen(true);
      return;
    }
    submittingRef.current = true;
    setCitationBusy(true);
    const targetIds: string[] = [];
    try {
      for (const candidate of candidates) {
        if (!candidate.paper && !candidate.file && !candidate.url.trim()) continue;
        updateCandidate(candidate.key, {error: ''});
        let paper = candidate.paper;
        if (!paper) {
          try {
            const imported = candidate.file ? await api.uploadPdf(candidate.file) : await api.ingestUrl(candidate.url.trim());
            paper = {id: imported.id, title: imported.title, libraryId: ''};
            updateCandidate(candidate.key, {paper});
          } catch (err) {
            updateCandidate(candidate.key, {error: (lang === 'zh' ? '导入失败：' : 'Import failed: ') + (err instanceof Error ? err.message : String(err))});
            setCitationOpen(true);
            return;
          }
        }
        if (candidate.libraryId && paper.libraryId !== candidate.libraryId) {
          try {
            await api.addDocumentToLibrary(candidate.libraryId, paper.id);
            paper = {...paper, libraryId: candidate.libraryId};
            updateCandidate(candidate.key, {paper});
          } catch (err) {
            updateCandidate(candidate.key, {error: (lang === 'zh' ? '论文已导入，但加入阅读库失败；重试不会重复导入：' : 'Paper imported, but library assignment failed; retrying will not reimport it: ') + (err instanceof Error ? err.message : String(err))});
            setCitationOpen(true);
            return;
          }
        }
        targetIds.push(paper.id);
      }
      onSubmitBranch(q, targetIds);
    } finally {
      submittingRef.current = false;
      setCitationBusy(false);
    }
  };

  const handleConfirmNewNote = () => {
    onCreateNote(newNoteTitle.trim());
  };

  if (mode === 'pill') {
    const pillLeft = Math.min(Math.max(132, selection.anchorX), window.innerWidth - 132);
    const pillTop = Math.max(60, selection.anchorY - 10);

    return (
      <div ref={popRef} className="selection-pill-wrap" style={{ left: pillLeft, top: pillTop }}>
        <div className="selection-pill-group">
          <button
            type="button"
            className="selection-pill-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              setMode('branch');
            }}
            title={t.pillTitle}
          >
            <CornerDownRight size={13} />
            <span>{t.pillBtn}</span>
          </button>
          <span className="selection-pill-divider" aria-hidden="true" />
          <button
            type="button"
            className="selection-pill-btn note-action"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              setMode('note');
            }}
            title={t.pillNoteTitle}
          >
            <StickyNote size={13} />
            <span>{t.pillNoteBtn}</span>
          </button>
        </div>
      </div>
    );
  }

  const defaultLeft = Math.min(Math.max(12, selection.anchorX - 175), window.innerWidth - 368);

  if (mode === 'note') {
    const estimatedHeight = notes.length > 0 ? Math.min(340, 185 + notes.length * 40) : 175;
    const preferAbove = selection.anchorY > estimatedHeight + 68;
    const defaultTop = preferAbove
      ? Math.max(60, selection.anchorY - estimatedHeight - 10)
      : Math.min(window.innerHeight - estimatedHeight - 16, Math.max(60, selection.anchorY + 28));
    const dialogLeft = customPos ? customPos.x : defaultLeft;
    const dialogTop = customPos ? customPos.y : defaultTop;

    return (
      <div ref={popRef} className="selection-popover selection-note-popover" style={{ left: dialogLeft, top: dialogTop }}>
        <div
          className="selection-popover-header"
          onMouseDown={(e) => handleHeaderMouseDown(defaultLeft, defaultTop, e)}
        >
          <span
            style={{
              fontSize: 12.5,
              fontWeight: 600,
              color: '#065f46',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <GripHorizontal size={13} style={{ color: '#6ee7b7', flexShrink: 0 }} />
            <StickyNote size={14} style={{ color: '#059669' }} />
            {t.notePickHeader}
          </span>
          <button className="btn btn-icon btn-ghost" style={{ width: 22, height: 22 }} onClick={onCancel}>
            <X size={13} />
          </button>
        </div>

        <div className="selection-popover-quote note-mode">
          <MarkdownContent content={selection.quoteText} className="popover-quote-md" />
        </div>

        <div className="note-create-row">
          <textarea
            ref={noteInputRef}
            rows={1}
            className="text-input note-create-textarea"
            placeholder={t.noteNewPlaceholder}
            value={newNoteTitle}
            onChange={(e) => setNewNoteTitle(e.target.value.replace(/\r?\n/g, ' '))}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
              lastCompositionEndRef.current = Date.now();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                return;
              }
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                !composingRef.current &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                handleConfirmNewNote();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-emerald"
            style={{ height: 32, padding: '0 10px', fontSize: 12, flexShrink: 0 }}
            onClick={handleConfirmNewNote}
          >
            <Plus size={13} />
            {t.noteNewCreateBtn}
          </button>
        </div>

        {notes.length > 0 && (
          <div className="note-existing-section">
            <div className="note-existing-label">{t.noteExistingLabel}</div>
            <div className="note-existing-list">
              {notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className="note-existing-item"
                  onClick={() => onAppendToNote(n.id)}
                >
                  <StickyNote size={13} style={{ color: '#059669', flexShrink: 0 }} />
                  <span className="note-existing-title" title={n.title}>
                    {n.title}
                  </span>
                  <span className="note-existing-meta">{t.noteCitationCount(n.citations.length)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const preferAbove = selection.anchorY > 250;
  const defaultTop = preferAbove
    ? Math.max(60, selection.anchorY - 205)
    : Math.min(window.innerHeight - 215, Math.max(60, selection.anchorY + 28));
  const dialogLeft = customPos ? customPos.x : Math.max(12, Math.min(defaultLeft, window.innerWidth - (citationOpen ? 452 : 368)));
  const dialogTop = customPos ? customPos.y : citationOpen ? Math.max(60, Math.min(defaultTop, window.innerHeight - Math.min(600, window.innerHeight - 72))) : defaultTop;

  return (
    <div ref={popRef} className={`selection-popover ${citationOpen ? 'citation-expanded' : ''}`} style={{ left: dialogLeft, top: dialogTop, maxHeight: citationOpen ? Math.max(160, window.innerHeight - dialogTop - 12) : undefined }}>
      <div
        className="selection-popover-header"
        onMouseDown={(e) => handleHeaderMouseDown(defaultLeft, defaultTop, e)}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <GripHorizontal size={13} style={{ color: 'var(--border-strong)', flexShrink: 0 }} />
          <CornerDownRight size={13} style={{ color: 'var(--accent)' }} />
          {selection.sourceKind === 'pdf'
            ? t.popPdfHeader(selection.quoteMeta?.page || '?')
            : t.popMsgHeader}
        </span>
        <button className="btn btn-icon btn-ghost" style={{ width: 22, height: 22 }} onClick={onCancel}>
          <X size={13} />
        </button>
      </div>

      <div className="selection-popover-quote">
        <div className="md-body popover-quote-md"><ReactMarkdown remarkPlugins={[remarkGfm, remarkMath, citationLinks]} rehypePlugins={[rehypeKatex]} components={{a: ({href, children, ...props}) => {
          const match = href?.match(/^#lr-citation-(\d+)$/);
          return match ? <button type="button" className="quote-citation-link" title={lang==='zh'?'在原文中查找参考文献':'Find reference in source'} onClick={()=>onJumpToReference(match[1])}>{children}</button> : <a {...props} href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
        }}}>{selection.quoteText}</ReactMarkdown></div>
      </div>

      <textarea
        ref={inputRef}
        className="chat-textarea"
        rows={2}
        placeholder={t.popPlaceholder}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
          lastCompositionEndRef.current = Date.now();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            return;
          }
          if (
            e.key === 'Enter' &&
            (e.metaKey || e.ctrlKey) &&
            !e.nativeEvent.isComposing &&
            !composingRef.current &&
            e.keyCode !== 229
          ) {
            e.preventDefault();
            handleConfirmBranch();
          }
        }}
      />

      <div className="citation-check">
        <button type="button" className="citation-toggle" aria-expanded={citationOpen} onClick={()=>{setCitationOpen(v=>!v); if (!pinned) { setPinned(true); onPinChange(true); }}}>
          <span>{lang==='zh'?'检查引用':'Check citations'} <small>{lang==='zh'?'（可选）':'(optional)'}</small></span><ChevronDown size={16} className={citationOpen ? 'open' : ''}/>
        </button>
        {citationOpen && <div className="citation-check-panel">
          <p className="citation-intro">{lang==='zh'?'为需要追问的论文提供链接或 PDF，也可以使用参考文献条目搜索。':'Provide a link or PDF for each paper, or search using its reference entry.'}</p>
          {candidates.map((candidate,index)=><div key={candidate.key} className="citation-candidate">
            <div className="citation-candidate-heading">
              <div className="citation-candidate-title"><strong>{lang==='zh'?`引用论文 ${index+1}`:`Cited paper ${index+1}`}</strong>{(candidate.citationIndex || candidate.reference.match(/\[(\d{1,4})\]/)?.[1]) && <span className="citation-index" title={lang==='zh'?'原文中的引用编号':'Citation number in the source'}>[{candidate.citationIndex || candidate.reference.match(/\[(\d{1,4})\]/)?.[1]}]</span>}</div>
              <button type="button" className="citation-remove" disabled={citationBusy} aria-label={lang==='zh'?`移除引用论文 ${index+1}`:`Remove cited paper ${index+1}`} onClick={()=>setCandidates(prev=>prev.filter(c=>c.key!==candidate.key))}><X size={13}/>{lang==='zh'?'移除':'Remove'}</button>
            </div>
            <label>{lang==='zh'?'原论文的参考文献条目（可选）':'Reference entry in the source (optional)'}<textarea className="text-input citation-reference-input" rows={3} maxLength={500} disabled={citationBusy || !!candidate.paper} value={candidate.reference} onChange={e=>updateCandidate(candidate.key,{reference:e.target.value, url:candidate.url || referenceDoiUrl(e.target.value), lookup:undefined})} placeholder={lang==='zh'?'例如 [12]、作者和年份，或参考文献条目':'For example [12], author and year, or a reference entry'}/></label>
            <small>{candidate.lookup === 'pending' ? (lang==='zh'?'正在原论文中查找参考文献…':'Looking up the reference in the source…') : candidate.lookup === 'found' ? (lang==='zh'?'已从原论文参考文献表自动填写，请核对。':'Filled from the source bibliography; please verify.') : candidate.lookup === 'missing' ? (lang==='zh'?'未找到对应条目，请检查编号或手动填写标题、DOI 等信息。':'Could not find the entry; check the number or enter the title or DOI manually.') : (lang==='zh'?'可填写编号、标题或 DOI 以查找这篇文献。':'Enter a number, title or DOI to find this paper.')}</small>
            {candidate.lookup !== 'found' && candidate.lookup !== 'pending' && /\[\d{1,4}\]/.test(candidate.reference) && <button type="button" className="citation-retry" disabled={citationBusy || !!candidate.paper} onClick={async()=>{setCitationBusy(true);setCitationError('');setCitationResults(null);setResultsKey(candidate.key);try{const result=await api.resolveCitation(documentId,candidate.reference);if(result.reference){const number=candidate.reference.match(/\[\d{1,4}\]/)?.[0] || '';setCandidates(previous=>previous.map(c=>c.key===candidate.key?{...c,reference:`${number} ${result.reference}`.trim().slice(0,500),url:c.url || referenceDoiUrl(result.reference || ''),lookup:'found'}:c));}else{setCitationError(lang==='zh'?'未能从原文找到该编号的参考文献，请手动补充。':'Could not find this number in the source; enter it manually.');}}catch(e){setCitationError(e instanceof Error?e.message:String(e));}finally{setCitationBusy(false);}}}>{lang==='zh'?'重新查找这个编号':'Look up this number again'}</button>}
            <div className="citation-source-section">
              <div className="citation-source-heading">{lang==='zh'?'查找或提供这篇论文':'Find or provide this paper'}</div>
              <small>{lang==='zh'?'根据上方参考文献搜索，或直接提供网页链接 / PDF。':'Search using the reference above, or provide a webpage URL / PDF.'}</small>
              <button type="button" className="btn citation-search-button" disabled={citationBusy || !!candidate.paper || !candidate.reference.trim()} onClick={async()=>{setCitationBusy(true);setCitationError('');setCitationResults(null);setResultsKey(candidate.key);try{setCitationResults((await api.searchCitations(candidate.reference)).results);}catch(e){setCitationError(e instanceof Error?e.message:String(e));}finally{setCitationBusy(false);}}}>{citationBusy && resultsKey===candidate.key?'…':lang==='zh'?'搜索这篇文献':'Search for this paper'}</button>
              <small>{lang==='zh'?'搜索会将参考文献文字发送至 Crossref；请确认搜索结果。':'Search sends the reference text to Crossref; verify the results.'}</small>
              {resultsKey===candidate.key && citationError && <small className="citation-check-error">{citationError}</small>}
              {resultsKey===candidate.key && citationResults && <div className="citation-check-results">{citationResults.length ? citationResults.map(item=><div key={item.doi}><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a><small>{item.authors.join(', ')} {item.year||''} · {item.doi}</small><button type="button" className="citation-result-use" disabled={citationBusy || !!candidate.paper} onClick={()=>updateCandidate(candidate.key,{url:item.url,file:null})}>{lang==='zh'?'使用此链接':'Use this link'}</button></div>) : <small>{lang==='zh'?'未找到匹配结果；请手动输入论文链接或提供 PDF。':'No matches; provide a paper URL or PDF.'}</small>}</div>}
              <label>{lang==='zh'?'论文网页 / PDF 链接':'Paper webpage / PDF URL'}<input className="text-input" type="url" disabled={citationBusy || !!candidate.paper} value={candidate.url} onChange={e=>updateCandidate(candidate.key,{url:e.target.value,file:null})} placeholder="https://..."/></label>
              {!candidate.paper && !candidate.file && !candidate.url.trim() && <small>{lang==='zh'?'未提供链接或 PDF 的条目不会加入此次追问。':'Without a URL or PDF, this entry will not be included in the follow-up.'}</small>}
              <label>{lang==='zh'?'或选择 PDF':'Or choose a PDF'}<input type="file" accept=".pdf,application/pdf" disabled={citationBusy || !!candidate.paper} onChange={e=>{const file=e.target.files?.[0];if(file)updateCandidate(candidate.key,{file,url:''});}}/></label>
            </div>
            {candidate.file && <small>{candidate.file.name}</small>}
            <label className="citation-library-select">{lang==='zh'?'新条目保存到':'Save new entry to'}
              <select className="text-input" value={candidate.libraryId} disabled={citationBusy || !!candidate.paper?.libraryId} onChange={e=>updateCandidate(candidate.key,{libraryId:e.target.value,error:''})}>
                <option value="">{lang==='zh'?'未归档阅读（默认）':'Unfiled (default)'}</option>
                {libraries.filter(l=>!l.system_unfiled).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
            {libraryError && <small className="citation-check-error">{lang==='zh'?'读取阅读库失败，可使用默认的未归档阅读。':'Could not load libraries; Unfiled remains available.'}</small>}
            <small>{candidate.libraryId ? (lang==='zh'?'提交后会创建新的阅读条目，并将其加入所选阅读库。':'Submitting creates a new reading entry and adds it to the selected library.') : (lang==='zh'?'提交后会创建新的阅读条目，并将其加入未归档阅读。':'Submitting creates a new reading entry in Unfiled.')}</small>
            {candidate.paper && <small>{lang==='zh'?`已准备：${candidate.paper.title}`:`Ready: ${candidate.paper.title}`}</small>}
            {candidate.error && <small className="citation-check-error">{candidate.error}</small>}
          </div>)}
          {candidates.length === 0 && <p className="citation-empty">{lang==='zh'?'当前没有引用论文。可添加一篇，或直接创建普通追问。':'No cited papers selected. Add one or create a regular follow-up.'}</p>}
          <button type="button" className="btn" disabled={citationBusy || candidates.length >= 20} onClick={addCandidate}><Plus size={13}/>{lang==='zh'?'添加另一篇引用':'Add another citation'}</button>
          <small>{lang==='zh'?'如导入后提交未完成，移除条目不会删除已经创建的阅读。':'If submission stops after import, removing an entry will not delete the reading already created.'}</small>
        </div>}
      </div>
      <div className="selection-popover-actions">
        <span className="selection-submit-hint">{citationBusy ? (lang==='zh'?'正在处理，请稍候…':'Working, please wait…') : !question.trim() ? (lang==='zh'?'请先在上方输入想追问的问题。':'Enter your follow-up question above.') : candidates.some(c=>!c.paper && (c.file || c.url.trim())) ? (lang==='zh'?'提交时会自动导入已提供的论文。':'Supplied papers will be imported when you submit.') : t.popHint}</span>
        <button
          className="btn btn-primary"
          style={{ height: 28, fontSize: 12 }}
          disabled={!question.trim() || citationBusy}
          onClick={handleConfirmBranch}
        >
          {candidates.some(c=>c.paper) ? (lang==='zh'?`创建 ${candidates.filter(c=>c.paper).length} 条共享追问`:`Create ${candidates.filter(c=>c.paper).length} shared discussions`) : t.popSubmit}
        </button>
      </div>
    </div>
  );
};
