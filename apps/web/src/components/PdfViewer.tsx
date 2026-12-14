import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PageLabel {
  from: number;
  to: number;
  label: string;
}

export interface PdfViewerHandle {
  scrollToPage: (page: number) => void;
}

interface Props {
  data: Uint8Array | null;
  labels?: PageLabel[];
  scale?: number;
}

/** Lazy page renderer: pages render to canvas only when scrolled into view. */
export const PdfViewer = forwardRef<PdfViewerHandle, Props>(function PdfViewer({ data, labels = [], scale = 0.9 }, ref) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    scrollToPage(page: number) {
      container.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  }));

  useEffect(() => {
    if (!data) {
      setDoc(null);
      return;
    }
    let cancelled = false;
    setError(null);
    // pdf.js transfers the buffer to its worker, so give it a copy.
    const task = pdfjs.getDocument({ data: data.slice() });
    task.promise.then(
      (d) => !cancelled && setDoc(d),
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [data]);

  if (error) return <div className="viewer-empty error">Could not open PDF: {error}</div>;
  if (!data) return <div className="viewer-empty">Nothing to preview yet.</div>;
  if (!doc) return <div className="viewer-empty">Loading PDF…</div>;

  const labelFor = (p: number) => labels.find((l) => p >= l.from && p <= l.to)?.label;
  return (
    <div className="viewer" ref={container}>
      <div className="viewer-count">{doc.numPages} pages</div>
      {Array.from({ length: doc.numPages }, (_, i) => (
        <Page key={i} doc={doc} page={i + 1} scale={scale} label={labelFor(i + 1)} />
      ))}
    </div>
  );
});

function Page({ doc, page, scale, label }: { doc: PDFDocumentProxy; page: number; scale: number; label?: string }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState({ w: 612 * scale, h: 792 * scale });

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | undefined;
    void doc.getPage(page).then((p) => {
      if (cancelled || !canvas.current) return;
      const viewport = p.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      const c = canvas.current;
      c.width = Math.floor(viewport.width * ratio);
      c.height = Math.floor(viewport.height * ratio);
      setSize({ w: viewport.width, h: viewport.height });
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      renderTask = p.render({ canvasContext: ctx, viewport });
      renderTask.promise.catch(() => undefined);
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [visible, doc, page, scale]);

  return (
    <div className="page" data-page={page} ref={holder} style={{ width: size.w, minHeight: size.h }}>
      <div className="page-badge">
        p. {page}
        {label ? ` · ${label}` : ''}
      </div>
      <canvas ref={canvas} style={{ width: size.w, height: size.h }} />
    </div>
  );
}
