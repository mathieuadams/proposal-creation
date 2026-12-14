import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { sourceBytes } from '../api';
import './PdfViewer'; // sets the pdf.js worker

const docs = new Map<string, Promise<PDFDocumentProxy>>();

/** One parsed pdf.js document per key, shared by every thumbnail on the page. */
export function getDoc(cacheKey: string, load: () => Promise<Uint8Array>): Promise<PDFDocumentProxy> {
  let d = docs.get(cacheKey);
  if (!d) {
    d = load().then((b) => pdfjs.getDocument({ data: b.slice() }).promise);
    d.catch(() => docs.delete(cacheKey));
    docs.set(cacheKey, d);
  }
  return d;
}

/** Thumbnail of a proposal layout source (library template or appendix document). */
export function Thumb({ proposalId, src, v, p, width = 120 }: { proposalId: string; src: string; v: number; p: number; width?: number }) {
  return <PdfThumb cacheKey={`${proposalId}|${src}@${v}`} load={() => sourceBytes(proposalId, src, v)} p={p} width={width} />;
}

/** Lazily rendered page thumbnail of any PDF. */
export function PdfThumb({ cacheKey, load, p, width = 120 }: { cacheKey: string; load: () => Promise<Uint8Array>; p: number; width?: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [height, setHeight] = useState(Math.round(width * 1.29));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setVisible(true), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | undefined;
    getDoc(cacheKey, load)
      .then((d) => d.getPage(p))
      .then((page) => {
        if (cancelled || !canvas.current) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / base.width });
        const ratio = window.devicePixelRatio || 1;
        canvas.current.width = Math.floor(viewport.width * ratio);
        canvas.current.height = Math.floor(viewport.height * ratio);
        setHeight(Math.round(viewport.height));
        const ctx = canvas.current.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        task = page.render({ canvasContext: ctx, viewport });
        task.promise.catch(() => undefined);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      task?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, cacheKey, p, width]);

  return (
    <div ref={holder} className="thumb" style={{ width, height }}>
      {failed ? <span className="muted small">no preview</span> : <canvas ref={canvas} style={{ width, height }} />}
    </div>
  );
}
