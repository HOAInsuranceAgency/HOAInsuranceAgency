import { createElement } from 'react';
import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const loader = vi.hoisted(() => vi.fn(() => ({
  promise: new Promise(() => {}), destroy: vi.fn(),
})));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/assets/test-pdf-worker.mjs' }));
vi.mock('pdfjs-dist', () => ({ getDocument: loader, GlobalWorkerOptions: {} }));
import PdfPreview from '../components/PdfPreview';

afterEach(() => { vi.unstubAllGlobals(); });

it('loads PDF symbols from the CRM origin even on a nested certificate route', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const previous = location.href;
  try {
    history.replaceState({}, '', '/accounts/test/policies');
    render(createElement(PdfPreview, { url: 'blob:local-test', title: 'Test certificate' }));
    expect(loader).toHaveBeenCalledWith(expect.objectContaining({
      url: 'blob:local-test',
      standardFontDataUrl: location.origin + '/standard_fonts/',
      disableAutoFetch: true,
    }));
  } finally {
    history.replaceState({}, '', previous);
  }
});
