export interface CharPos {
  node: Text;
  offset: number;
}

/**
 * Flatten highlightable text nodes inside a rendered Markdown container into a
 * whitespace-normalized string with exact (Text, offset) back-pointers.
 * Skips rendered KaTeX formulas and <pre> code blocks so DOM math/code structures stay intact.
 */
export function buildNormalizedIndex(container: HTMLElement): { norm: string; map: CharPos[] } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const el = node.parentElement;
      if (!el) return NodeFilter.FILTER_REJECT;
      if (el.closest('.katex, pre')) {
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

/**
 * Compute exact [start_offset, end_offset) in buildNormalizedIndex(container) for a live DOM Range.
 * Works accurately even when the selection crosses <strong>, <em>, multiple paragraphs, or KaTeX formulas.
 */
export function computeNormalizedOffsetsForRange(
  container: HTMLElement,
  range: Range
): { start_offset: number; end_offset: number } | null {
  const { map } = buildNormalizedIndex(container);
  if (!map.length) return null;

  let startOffset = -1;
  let endOffset = -1;

  const probe = document.createRange();
  for (let i = 0; i < map.length; i++) {
    const pos = map[i];
    try {
      probe.setStart(pos.node, pos.offset);
      probe.setEnd(pos.node, Math.min(pos.offset + 1, pos.node.nodeValue?.length || pos.offset + 1));
      // Check if this character lies inside [range.start, range.end)
      const startsBeforeRangeEnd = range.compareBoundaryPoints(Range.START_TO_END, probe) > 0;
      const endsAfterRangeStart = range.compareBoundaryPoints(Range.END_TO_START, probe) < 0;
      if (startsBeforeRangeEnd && endsAfterRangeStart) {
        if (startOffset === -1) startOffset = i;
        endOffset = i + 1;
      }
    } catch {
      // ignore detached boundary errors
    }
  }

  if (startOffset === -1 || endOffset <= startOffset) return null;
  return { start_offset: startOffset, end_offset: endOffset };
}

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'TR',
  'PRE',
  'SECTION',
  'ARTICLE',
]);

/**
 * Extract clean, readable text from a live browser Range inside a rendered Markdown container.
 * Eliminates KaTeX double-text pollution (.katex-mathml + .katex-html) by replacing each
 * KaTeX formula with its original LaTeX ($...$ or $$...$$), and preserves clean paragraph breaks.
 */
export function extractCleanSelectionText(range: Range): string {
  const frag = range.cloneContents();
  const wrapper = document.createElement('div');
  wrapper.appendChild(frag);

  // 1. Replace complete .katex-display blocks with $$...$$
  wrapper.querySelectorAll('.katex-display').forEach((el) => {
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const tex = ann?.textContent?.trim();
    if (tex) {
      el.replaceWith(document.createTextNode(`\n$$${tex}$$\n`));
    } else {
      el.querySelectorAll('.katex-mathml').forEach((m) => m.remove());
    }
  });

  // 2. Replace inline .katex spans with $...$
  wrapper.querySelectorAll('.katex').forEach((el) => {
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const tex = ann?.textContent?.trim();
    if (tex) {
      el.replaceWith(document.createTextNode(`$${tex}$`));
    } else {
      el.querySelectorAll('.katex-mathml').forEach((m) => m.remove());
    }
  });

  // 3. Remove any stray partial .katex-mathml fragments if selection began/ended mid-formula
  wrapper.querySelectorAll('.katex-mathml, annotation').forEach((m) => m.remove());

  // 4. Serialize cleanly preserving block boundaries
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.nodeValue || '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.tagName === 'BR') {
      parts.push('\n');
      return;
    }
    const isBlock = BLOCK_TAGS.has(el.tagName);
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
      parts.push('\n');
    }
    el.childNodes.forEach(walk);
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
      parts.push('\n');
    }
  };

  walk(wrapper);

  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Recover clean Markdown (with real $...$ / $$...$$ LaTeX) for legacy quotes that were
 * captured before the KaTeX-aware extractor (containing Unicode MathML dumps like
 * U+1D400..U+1D7FF, \u200B, or \u2061).
 * For clean quotes (all new selections), returns rawQuote untouched.
 */
export function recoverCleanQuoteDisplay(rawQuote: string, sourceMarkdown?: string | null): string {
  if (!rawQuote) return '';
  const hasLegacyMathDump = /[\u{1D400}-\u{1D7FF}\u200B\u2061]/u.test(rawQuote);
  if (!hasLegacyMathDump) return rawQuote;

  if (sourceMarkdown) {
    const chunks = extractProseChunks(rawQuote);
    if (chunks.length > 0) {
      const findInMd = (chunk: string, minPos: number, preferTail: boolean): [number, number] | null => {
        const cleanParts = [
          chunk,
          chunk.replace(/^[A-Za-z0-9_.\-+−=<>≤≥≈\[\]()%\s]+(?=[，。；：、）\u4e00-\u9fff])/, '').trim(),
          chunk.replace(/(?<=[（(\u4e00-\u9fff])[A-Za-z0-9_.\-+−=<>≤≥≈\[\]()%\s]+$/, '').trim(),
          ...chunk
            .split(/[（(][^）)]*[）)]|(?<=[。；：！？.,;:])\s*/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 4 && /[\u4e00-\u9fff]{2,}|[A-Za-z]{3,}/.test(s)),
        ];
        if (preferTail) {
          if (chunk.length > 14) cleanParts.push(chunk.slice(-14).trim());
        } else {
          if (chunk.length > 14) cleanParts.push(chunk.slice(0, 14).trim());
        }

        // Also match against markdown stripped of ** / * inline emphasis by building a simple regex
        for (const p of cleanParts) {
          if (p.length < 4) continue;
          const idx = sourceMarkdown.indexOf(p, minPos);
          if (idx !== -1) return [idx, idx + p.length];
          // Allow optional ** or * around characters inside sourceMarkdown
          const loosePattern = Array.from(p)
            .map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('(?:\\*{1,2})?');
          const looseRe = new RegExp(loosePattern);
          const m = looseRe.exec(sourceMarkdown.slice(minPos));
          if (m) {
            const abs = minPos + m.index;
            return [abs, abs + m[0].length];
          }
        }
        return null;
      };

      let startMatch: [number, number] | null = null;
      let startIdx = -1;
      for (let i = 0; i < chunks.length; i++) {
        const m = findInMd(chunks[i], 0, false);
        if (m) {
          startMatch = m;
          startIdx = i;
          break;
        }
      }
      if (startMatch) {
        let endPos = startMatch[1];
        const maxLen = Math.max(rawQuote.length * 1.8 + 200, 500);
        for (let j = chunks.length - 1; j > startIdx; j--) {
          const m = findInMd(chunks[j], startMatch[0], true);
          if (m && m[1] > endPos && m[1] - startMatch[0] <= maxLen) {
            endPos = m[1];
            break;
          }
        }
        // Extend start slightly back to include leading bold markers ** if split mid-tag
        let startPos = startMatch[0];
        if (startPos >= 2 && sourceMarkdown.slice(startPos - 2, startPos) === '**') {
          startPos -= 2;
        }
        return sourceMarkdown
          .slice(startPos, endPos)
          .replace(/^[ \t]{2,}(?=[*\-+]\s|\d+\.\s)/gm, '')
          .trim();
      }
    }
  }

  return rawQuote.replace(/[\u200B\u2061]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Strip LaTeX ($...$ / $$...$$) and legacy KaTeX MathML dumps to extract clean prose segments
 * that actually exist in `buildNormalizedIndex(container).norm`.
 */
function extractProseChunks(rawQuote: string): string[] {
  // Remove $$...$$ and $...$ first
  const withoutLatex = rawQuote
    .replace(/\$\$[\s\S]*?\$\$/g, '\n')
    .replace(/\$[^$\n]+?\$/g, '\n');

  const rawLines = withoutLatex.split(/\r?\n/);
  const chunks: string[] = [];
  for (const line of rawLines) {
    // Strip zero-width characters & Unicode math italic blocks
    const cleaned = line
      .replace(/[\u200B\u2061]/g, '')
      .replace(/[\u{1D400}-\u{1D7FF}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 3) continue;
    // Skip lines that are purely formula fragments (no CJK and no 3-letter English word)
    const hasProse = /[\u4e00-\u9fff]{2,}|[A-Za-z]{3,}/.test(cleaned);
    if (!hasProse) continue;
    chunks.push(cleaned);
  }
  return chunks;
}

/**
 * Locate the [start, end) span of a quote inside `norm` (which omits `.katex` content).
 * Supports:
 *   1. Exact stored [start_offset, end_offset)
 *   2. Direct normalized full-string match (after stripping $...$)
 *   3. Full-range start-to-end anchor matching across multiple paragraphs & KaTeX formulas
 *   4. Fallback to longest matching chunk
 */
export function findQuoteSpanInNorm(
  norm: string,
  rawQuote: string,
  meta?: { start_offset?: number; end_offset?: number } | null
): [number, number] | null {
  if (!norm) return null;

  // 1. Exact saved normalized offsets (100% character-accurate)
  if (
    meta &&
    typeof meta.start_offset === 'number' &&
    typeof meta.end_offset === 'number' &&
    meta.start_offset >= 0 &&
    meta.end_offset > meta.start_offset &&
    meta.end_offset <= norm.length
  ) {
    return [meta.start_offset, meta.end_offset];
  }

  const trimmed = (rawQuote || '').trim();
  if (trimmed.length < 2) return null;

  // 2. Direct full match (both raw and LaTeX-stripped)
  const normRaw = trimmed.replace(/\s+/g, ' ').trim();
  const directIdx = norm.indexOf(normRaw);
  if (directIdx !== -1) {
    return [directIdx, directIdx + normRaw.length];
  }

  const normNoLatex = trimmed
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+?\$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (normNoLatex.length >= 2) {
    const idx = norm.indexOf(normNoLatex);
    if (idx !== -1) {
      return [idx, idx + normNoLatex.length];
    }
  }

  // 3. Multi-paragraph / KaTeX-crossing range match: find earliest & latest clean prose anchors
  const chunks = extractProseChunks(trimmed);
  if (chunks.length > 0) {
    // Helper to find a chunk or its clean prefix/suffix inside norm starting from minPos
    const matchChunk = (chunk: string, minPos: number, preferTail = false): [number, number] | null => {
      // Try exact chunk first
      const exact = norm.indexOf(chunk, minPos);
      if (exact !== -1) return [exact, exact + chunk.length];

      // Strip leading/trailing math-like prefix/suffix (common in legacy KaTeX visual lines like "g=−0.23，")
      const subParts = chunk
        .split(/[（(][^）)]*[）)]|(?<=[。；：！？.,;:])\s*/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 4 && /[\u4e00-\u9fff]{2,}|[A-Za-z]{3,}/.test(s));

      // Also try stripping any leading ascii math formula before CJK punctuation (e.g. "g=−0.23，...")
      const strippedLead = chunk.replace(/^[A-Za-z0-9_.\-+−=<>≤≥≈\[\]()%\s]+(?=[，。；：、）\u4e00-\u9fff])/, '').trim();
      const strippedTail = chunk.replace(/(?<=[（(\u4e00-\u9fff])[A-Za-z0-9_.\-+−=<>≤≥≈\[\]()%\s]+$/, '').trim();

      const cands: string[] = [];
      if (strippedLead.length >= 4) cands.push(strippedLead);
      if (strippedTail.length >= 4 && !cands.includes(strippedTail)) cands.push(strippedTail);
      if (preferTail) {
        for (let k = subParts.length - 1; k >= 0; k--) {
          if (!cands.includes(subParts[k])) cands.push(subParts[k]);
        }
        if (chunk.length > 14) cands.push(chunk.slice(-14).trim());
      } else {
        for (const sp of subParts) {
          if (!cands.includes(sp)) cands.push(sp);
        }
        if (chunk.length > 14) cands.push(chunk.slice(0, 14).trim());
      }

      for (const c of cands) {
        if (c.length < 4) continue;
        const pos = norm.indexOf(c, minPos);
        if (pos !== -1) return [pos, pos + c.length];
      }
      return null;
    };

    let startMatch: [number, number] | null = null;
    let startChunkIdx = -1;
    for (let i = 0; i < chunks.length; i++) {
      const m = matchChunk(chunks[i], 0, false);
      if (m) {
        startMatch = m;
        startChunkIdx = i;
        break;
      }
    }

    if (startMatch) {
      let bestEnd = startMatch[1];
      const maxSpanLen = Math.max(trimmed.length * 1.6 + 160, 400);
      for (let j = chunks.length - 1; j > startChunkIdx; j--) {
        const m = matchChunk(chunks[j], startMatch[0], true);
        if (m && m[1] > bestEnd && m[1] - startMatch[0] <= maxSpanLen) {
          bestEnd = m[1];
          break;
        }
      }
      return [startMatch[0], bestEnd];
    }
  }

  // 4. Last-resort short head/tail fallback
  if (normNoLatex.length > 16) {
    const head = normNoLatex.slice(0, 16).trim();
    const tail = normNoLatex.slice(-16).trim();
    const hIdx = head.length >= 4 ? norm.indexOf(head) : -1;
    const tIdx = tail.length >= 4 ? norm.indexOf(tail, hIdx >= 0 ? hIdx : 0) : -1;
    if (hIdx !== -1 && tIdx !== -1 && tIdx >= hIdx && tIdx + tail.length - hIdx <= trimmed.length * 2 + 120) {
      return [hIdx, tIdx + tail.length];
    }
    if (hIdx !== -1) return [hIdx, hIdx + head.length];
    if (tIdx !== -1) return [tIdx, tIdx + tail.length];
  }

  return null;
}
