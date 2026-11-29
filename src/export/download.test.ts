import { afterEach, describe, expect, test, vi } from 'vitest';
import { downloadBlob } from './download';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('downloadBlob', () => {
  test('clicks an anchor with the object URL and file name, then revokes the URL', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:test-url');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute('href') ?? '', download: this.download });
    });
    const blob = new Blob(['x']);
    downloadBlob(blob, 'a.xlsx');
    expect(create).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([{ href: 'blob:test-url', download: 'a.xlsx' }]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(revoke).toHaveBeenCalledWith('blob:test-url');
  });
});
