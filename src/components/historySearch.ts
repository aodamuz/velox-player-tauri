import type { HistoryEntry } from '../storage';

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function splitSearchTerms(query: string): string[] {
  const normalized = normalizeSearchText(query).trim();
  if (!normalized) return [];
  return normalized.split(/\s+/);
}

export function filterHistoryEntries(history: HistoryEntry[], query: string): HistoryEntry[] {
  const terms = splitSearchTerms(query);
  if (terms.length === 0) return history;

  return history.filter((entry) => {
    const haystack = normalizeSearchText(`${entry.title} ${entry.subtitle}`);
    return terms.every((term) => haystack.includes(term));
  });
}

export interface TextHighlightSegment {
  text: string;
  matched: boolean;
}

export function getHighlightSegments(text: string, query: string): TextHighlightSegment[] {
  const terms = splitSearchTerms(query);
  if (terms.length === 0 || !text) {
    return [{ text, matched: false }];
  }

  // Build normalized string with an index map back to original UTF-16 code units.
  const normChars: string[] = [];
  const normToOrigStart: number[] = [];
  const normToOrigEnd: number[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const nextCode = text.codePointAt(i);
    const charLen = nextCode !== undefined && nextCode > 0xffff ? 2 : 1;
    const rawChar = text.slice(i, i + charLen);
    const normalizedChar = rawChar
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    for (let j = 0; j < normalizedChar.length; j++) {
      normChars.push(normalizedChar[j]);
      normToOrigStart.push(i);
      normToOrigEnd.push(i + charLen);
    }

    if (charLen === 2) i++;
    void ch;
  }

  const normText = normChars.join('');
  const ranges: Array<[number, number]> = [];

  for (const term of terms) {
    let from = 0;
    while (from < normText.length) {
      const idx = normText.indexOf(term, from);
      if (idx === -1) break;
      const start = normToOrigStart[idx];
      const end = normToOrigEnd[idx + term.length - 1];
      ranges.push([start, end]);
      from = idx + term.length;
    }
  }

  if (ranges.length === 0) {
    return [{ text, matched: false }];
  }

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && range[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], range[1]);
    } else {
      merged.push([range[0], range[1]]);
    }
  }

  const segments: TextHighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), matched: false });
    }
    segments.push({ text: text.slice(start, end), matched: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }
  return segments;
}
