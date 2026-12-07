import React, { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import type { NoteCitation, TreeNode } from '../types';
import { buildNormalizedIndex, findQuoteSpanInNorm } from '../utils/selection';

export interface NoteCitationWithTitle extends NoteCitation {
  noteTitle: string;
}

interface MarkdownContentProps {
  content: string;
  childBranches?: TreeNode[];
  activeBranchId?: string | null;
  onClickBranch?: (nodeId: string) => void;
  noteCitations?: NoteCitationWithTitle[];
  activeCitationId?: string | null;
  onClickNoteCitation?: (noteId: string, citationId: string) => void;
  imageReferer?: string | null;
  className?: string;
}

const StaticMarkdown = React.memo(
  ({ content, imageReferer }: { content: string; imageReferer?: string | null }) => (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        a: ({ ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
        img: ({ src, alt, ...props }) => {
          const rawSrc = typeof src === 'string' ? src : '';
          const proxiedSrc =
            imageReferer && /^https?:\/\//i.test(rawSrc)
              ? `/api/image-proxy?url=${encodeURIComponent(rawSrc)}&referer=${encodeURIComponent(imageReferer)}`
              : rawSrc;
          return (
            <img
              {...props}
              src={proxiedSrc}
              alt={alt || ''}
              style={{ maxWidth: '100%', height: 'auto', borderRadius: 6 }}
            />
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  )
);

function clearExistingHighlights(container: HTMLElement) {
  const prevMarks = container.querySelectorAll('mark.branch-highlight, mark.note-highlight');
  prevMarks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  });

  const prevKatex = container.querySelectorAll('.katex.katex-branch-hl, .katex.katex-note-hl');
  prevKatex.forEach((el) => {
    const k = el as HTMLElement;
    k.classList.remove(
      'katex-branch-hl',
      'katex-note-hl',
      'active-branch',
      'active-citation'
    );
    delete k.dataset.branchId;
    delete k.dataset.noteId;
    delete k.dataset.citationId;
    k.removeAttribute('title');
  });
}

function isNodeBetween(node: Node, firstNode: Node, lastNode: Node): boolean {
  const afterFirst =
    (firstNode.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const beforeLast =
    (lastNode.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
  return afterFirst && beforeLast;
}

function applyQuoteHighlights(
  container: HTMLElement,
  branches: TreeNode[],
  noteCitations: NoteCitationWithTitle[]
) {
  clearExistingHighlights(container);

  if (!branches.length && !noteCitations.length) return;

  // Build ONE canonical normalized index over the clean unwrapped DOM so branches
  // and note citations never obscure text from each other!
  const { norm, map } = buildNormalizedIndex(container);
  if (!norm || !map.length) return;

  const branchAt: Array<TreeNode | null> = new Array(map.length).fill(null);
  const noteAt: Array<NoteCitationWithTitle | null> = new Array(map.length).fill(null);

  const katexNodes = Array.from(container.querySelectorAll('.katex')) as HTMLElement[];

  for (const branch of branches) {
    const span = findQuoteSpanInNorm(norm, branch.quote_text || '', branch.quote_meta);
    if (!span) continue;
    const [start, end] = span;
    for (let i = start; i < end && i < map.length; i++) {
      if (!branchAt[i]) branchAt[i] = branch;
    }
    const firstText = map[start]?.node;
    const lastText = map[Math.min(end - 1, map.length - 1)]?.node;
    if (firstText && lastText && katexNodes.length) {
      for (const kEl of katexNodes) {
        if (isNodeBetween(kEl, firstText, lastText)) {
          kEl.classList.add('katex-branch-hl');
          kEl.dataset.branchId = branch.id;
          kEl.title = `L${branch.depth}: ${branch.title}`;
        }
      }
    }
  }

  for (const citation of noteCitations) {
    const span = findQuoteSpanInNorm(norm, citation.quote_text || '', citation.quote_meta);
    if (!span) continue;
    const [start, end] = span;
    for (let i = start; i < end && i < map.length; i++) {
      if (!noteAt[i]) noteAt[i] = citation;
    }
    const firstText = map[start]?.node;
    const lastText = map[Math.min(end - 1, map.length - 1)]?.node;
    if (firstText && lastText && katexNodes.length) {
      for (const kEl of katexNodes) {
        if (isNodeBetween(kEl, firstText, lastText)) {
          kEl.classList.add('katex-note-hl');
          kEl.dataset.noteId = citation.note_id;
          kEl.dataset.citationId = citation.id;
          kEl.title = kEl.title
            ? `${kEl.title} | 📝 ${citation.noteTitle}`
            : `📝 ${citation.noteTitle}`;
        }
      }
    }
  }

  // Group contiguous indices that share the same (Text node, branch, citation)
  interface Segment {
    node: Text;
    start: number;
    end: number;
    branch: TreeNode | null;
    citation: NoteCitationWithTitle | null;
  }

  const segments: Segment[] = [];
  for (let i = 0; i < map.length; i++) {
    const b = branchAt[i];
    const c = noteAt[i];
    if (!b && !c) continue;
    const pos = map[i];
    const last = segments[segments.length - 1];
    if (
      last &&
      last.node === pos.node &&
      last.branch === b &&
      last.citation === c &&
      pos.offset <= last.end + 1
    ) {
      last.end = pos.offset + 1;
    } else {
      segments.push({
        node: pos.node,
        start: pos.offset,
        end: pos.offset + 1,
        branch: b,
        citation: c,
      });
    }
  }

  // Apply in reverse order so splitting earlier offsets never invalidates later ones on the same Text node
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
    const classes: string[] = [];
    const titles: string[] = [];

    if (seg.branch) {
      classes.push('branch-highlight');
      mark.dataset.branchId = seg.branch.id;
      titles.push(`L${seg.branch.depth}: ${seg.branch.title}`);
    }
    if (seg.citation) {
      classes.push('note-highlight');
      mark.dataset.noteId = seg.citation.note_id;
      mark.dataset.citationId = seg.citation.id;
      titles.push(`📝 ${seg.citation.noteTitle}`);
    }
    if (seg.branch && seg.citation) {
      classes.push('dual-highlight');
    }

    mark.className = classes.join(' ');
    mark.title = titles.join(' | ');
    try {
      range.surroundContents(mark);
    } catch {
      // ignore if DOM boundary prevents wrapping
    }
  }
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({
  content,
  childBranches = [],
  activeBranchId = null,
  onClickBranch,
  noteCitations = [],
  activeCitationId = null,
  onClickNoteCitation,
  imageReferer = null,
  className = '',
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const branchKey = childBranches
    .map((b) => `${b.id}:${b.depth}:${b.title}:${b.quote_text || ''}:${b.quote_meta?.start_offset ?? ''}`)
    .join('|');
  const citationKey = noteCitations
    .map((c) => `${c.id}:${c.note_id}:${c.noteTitle}:${c.quote_text}:${c.quote_meta?.start_offset ?? ''}`)
    .join('|');

  useEffect(() => {
    if (!ref.current) return;
    applyQuoteHighlights(ref.current, childBranches, noteCitations);
  }, [content, branchKey, citationKey]);

  // Toggle active blue border on matching branch <mark> & .katex spans without rebuilding DOM marks
  useEffect(() => {
    if (!ref.current) return;
    const els = ref.current.querySelectorAll('mark.branch-highlight, .katex.katex-branch-hl');
    els.forEach((el) => {
      const m = el as HTMLElement;
      const isMatch = Boolean(activeBranchId && m.dataset.branchId === activeBranchId);
      m.classList.toggle('active-branch', isMatch);
    });
  }, [activeBranchId, content, branchKey, citationKey]);

  // Toggle active emerald border on matching note citation <mark> & .katex spans
  useEffect(() => {
    if (!ref.current) return;
    const els = ref.current.querySelectorAll('mark.note-highlight, .katex.katex-note-hl');
    els.forEach((el) => {
      const m = el as HTMLElement;
      const isMatch = Boolean(activeCitationId && m.dataset.citationId === activeCitationId);
      m.classList.toggle('active-citation', isMatch);
    });
  }, [activeCitationId, content, branchKey, citationKey]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const hl = target?.closest(
      'mark.branch-highlight, mark.note-highlight, .katex.katex-branch-hl, .katex.katex-note-hl'
    ) as HTMLElement | null;
    if (!hl) return;

    const hasBranch = Boolean(hl.dataset.branchId && onClickBranch);
    const hasNote = Boolean(hl.dataset.noteId && hl.dataset.citationId && onClickNoteCitation);

    if (hasNote && !hasBranch) {
      e.stopPropagation();
      onClickNoteCitation!(hl.dataset.noteId!, hl.dataset.citationId!);
      return;
    }
    if (hasBranch) {
      e.stopPropagation();
      onClickBranch!(hl.dataset.branchId!);
    }
  };

  return (
    <div ref={ref} className={`md-body ${className}`} onClick={handleClick}>
      <StaticMarkdown content={content} imageReferer={imageReferer} />
    </div>
  );
};
