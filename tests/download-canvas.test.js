// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { downloadCanvas } from '../src/export/renderScene.js';

// A very large export on a low-memory device encodes to a null blob. The
// download used to return quietly, so the export was reported as done (and a
// free full-resolution credit spent) with no file.
describe('downloadCanvas', () => {
  it('rejects when the browser cannot encode the image', async () => {
    const canvas = { toBlob: (cb) => cb(null) };
    await expect(downloadCanvas('map.png', canvas)).rejects.toThrow(/out of memory/);
  });

  it('resolves once the download has started', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const canvas = { toBlob: (cb) => cb(new Blob(['png'])) };
    await expect(downloadCanvas('map.png', canvas)).resolves.toBeUndefined();
    expect(click).toHaveBeenCalledTimes(1);
  });
});
