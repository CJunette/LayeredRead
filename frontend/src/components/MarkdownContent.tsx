import React, { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import type { TreeNode } from '../types';

interface MarkdownContentProps {
  content: string;
  childBranches?: TreeNode[];
  activeBranchId?: string | null;
  onClickBranch?: (nodeId: string) => void;
  className?: string;
}

const StaticMarkdown = React.memo(({ content }: { content: string }) => (
  <ReactMarkdown
    remarkPlugins={[remarkGfm, remarkMath]}
    rehypePlugins={[rehypeKatex]}
    components={{
      a: ({ ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
    }}
  >
    {content}
  </ReactMarkdown>
));

interface CharPos {
  node: Text;
  offset: number;
}

/**
 * Flatten highlightable text nodes into a whitespace-normalized string with exact (node, offset) back-pointers.
 * Allows highlighting quotes that span across <strong>, <em>, <code>, <a>, or multiple paragraphs while
 * leaving rendered KaTeX formulas and <pre> code blocks untouched.
 */
function buildNormalizedIndex(container: HTMLElement): { norm: string; map: CharPos[] } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const el = node.parentElement;
      if (!el) return NodeFilter.FILTER_REJECT;
      if (el.closest('.katex, pre, mark.branch-highlight')) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!node.nodeValue) {
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let norm = '';
  const map: CharPos[] = [];
  let prevWasSpace = true;

  let n: Node | null;
  while ((n = walker.nextNode())) {
    const tn = n as Text;
    const val = tn.nodeValue || '';
    for (let i = 0; i < val.length; i++) {
      const ch = val[i];
      if (/\s/.test(ch)) {
        if (!prevWasSpace) {
          norm += ' ';
          map.push({ node: tn, offset: i });
          prevWasSpace = true;
        }
      } else {
        norm += ch;
        map.push({ node: tn, offset: i });
        prevWasSpace = false;
      }
    }
  }
  return { norm, map };
}

function wrapSpanInMarks(
  map: CharPos[],
  startIdx: number,
  endIdx: number,
  branch: TreeNode
): boolean {
  if (startIdx < 0 || endIdx <= startIdx || endIdx > map.length) return false;

  // Group contiguous indices by Text node
  const segments: Array<{ node: Text; start: number; end: number }> = [];
  for (let i = startIdx; i < endIdx; i++) {
    const pos = map[i];
    const last = segments[segments.length - 1];
    if (last && last.node === pos.node) {
      last.end = pos.offset + 1;
    } else {
      segments.push({ node: pos.node, start: pos.offset, end: pos.offset + 1 });
    }
  }

  let wrappedAny = false;
  // Apply in reverse order so splitting earlier offsets doesn't invalidate later ones on the same Text node
  for (let s = segments.length - 1; s >= 0; s--) {
    const seg = segments[s];
    if (!seg.node.parentNode) continue;
    const maxLen = seg.node.nodeValue?.length || 0;
    const clampedStart = Math.max(0, Math.min(seg.start, maxLen));
    const clampedEnd = Math.max(clampedStart, Math.min(seg.end, maxLen));
    if (clampedEnd <= clampedStart) continue;

    const range = document.createRange();
    range.setStart(seg.node, clampedStart);
    range.setEnd(seg.node, clampedEnd);

    const mark = document.createElement('mark');
    mark.className = 'branch-highlight';
    mark.dataset.branchId = branch.id;
    mark.title = `L${branch.depth}: ${branch.title}`;
    try {
      range.surroundContents(mark);
      wrappedAny = true;
    } catch {
      // ignore if DOM boundary prevents wrapping
    }
  }
  return wrappedAny;
}

function applyQuoteHighlights(container: HTMLElement, branches: TreeNode[]) {
  // Unwrap any prior marks cleanly first
  const prevMarks = container.querySelectorAll('mark.branch-highlight');
  prevMarks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  });

  if (!branches.length) return;

  for (const branch of branches) {
    const rawQuote = (branch.quote_text || '').trim();
    if (rawQuote.length < 2) continue;

    // Rebuild index per branch so previous mark insertions don't stale Text node references
    const { norm, map } = buildNormalizedIndex(container);
    if (!norm) continue;

    const normFull = rawQuote.replace(/\s+/g, ' ').trim();
    const candidates: string[] = [normFull];

    // Also try line chunks or long sub-phrases if quote crossed a KaTeX block
    const lineChunks = rawQuote
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l.length >= 4)
      .sort((a, b) => b.length - a.length);
    for (const c of lineChunks) {
      if (!candidates.includes(c)) candidates.push(c);
    }
    if (normFull.length > 16) {
      const head = normFull.slice(0, 16).trim();
      const tail = normFull.slice(-16).trim();
      if (head.length >= 4 && !candidates.includes(head)) candidates.push(head);
      if (tail.length >= 4 && !candidates.includes(tail)) candidates.push(tail);
    }

    for (const target of candidates) {
      const idx = norm.indexOf(target);
      if (idx !== -1) {
        if (wrapSpanInMarks(map, idx, idx + target.length, branch)) {
          break;
        }
      }
    }
  }
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({
  content,
  childBranches = [],
  activeBranchId = null,
  onClickBranch,
  className = '',
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const branchKey = childBranches.map((b) => `${b.id}:${b.depth}:${b.title}:${b.quote_text || ''}`).join('|');

  useEffect(() => {
    if (!ref.current) return;
    applyQuoteHighlights(ref.current, childBranches);
  }, [content, branchKey]);

  // Toggle active blue border on matching <mark> spans without rebuilding DOM marks
  useEffect(() => {
    if (!ref.current) return;
    const marks = ref.current.querySelectorAll('mark.branch-highlight');
    marks.forEach((el) => {
      const m = el as HTMLElement;
      const isMatch = Boolean(activeBranchId && m.dataset.branchId === activeBranchId);
      m.classList.toggle('active-branch', isMatch);
    });
  }, [activeBranchId, content, branchKey]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const mark = target?.closest('mark.branch-highlight') as HTMLElement | null;
    if (mark && mark.dataset.branchId && onClickBranch) {
      e.stopPropagation();
      onClickBranch(mark.dataset.branchId);
    }
  };

  return (
    <div ref={ref} className={`md-body ${className}`} onClick={handleClick}>
      <StaticMarkdown content={content} />
    </div>
  );
};
