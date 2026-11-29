/** One chosen file. PDFs list their pages; an empty page list means "use the file as it is". */
export interface BatchSource {
  id: string;
  kind: 'image' | 'pdf';
  pages: { page: number; joinsPrevious: boolean }[];
}

/** One receipt to create: which pages of its source belong to it (empty: the whole file). */
export interface ReceiptPlan {
  /** Stable client key, so a retry never creates a second draft. */
  key: string;
  sourceId: string;
  pages: number[];
}

/** Page numbers (1-based) per receipt; a page flagged as joining belongs to the receipt before it. */
export function groupPages(joinsPrevious: boolean[]): number[][] {
  const groups: number[][] = [];
  joinsPrevious.forEach((joins, i) => {
    if (joins && groups.length > 0) groups[groups.length - 1].push(i + 1);
    else groups.push([i + 1]);
  });
  return groups;
}

export function planReceipts(sources: BatchSource[], newKey: () => string): ReceiptPlan[] {
  return sources.flatMap((s): ReceiptPlan[] => {
    if (s.kind === 'image' || s.pages.length === 0) return [{ key: newKey(), sourceId: s.id, pages: [] }];
    const numbers = s.pages.map((p) => p.page);
    return groupPages(s.pages.map((p) => p.joinsPrevious))
      .map((group) => ({ key: newKey(), sourceId: s.id, pages: group.map((i) => numbers[i - 1]) }));
  });
}
