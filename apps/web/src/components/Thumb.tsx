import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { sourceBytes } from '../api';
import './PdfViewer'; // sets the pdf.js worker

const docs = new Map<string, Promise<PDFDocumentProxy>>();

/** One parsed pdf.js document per source version, shared by every thumbnail on the page. */
export function getSourceDoc(proposalId: string, src: string, v: number): Promise<PDFDocumentProxy> {
  const k = `${proposalId}|${src}@${v}`;
  let d = docs.get(k);
  if (!d) {
    d = sourceBytes(proposalId, src, v).then((b) => pdfjs.getDocument({ data: b.slice() }).promise);
    d.catch(() => docs.delete(k));
    docs.set(k, d);
  }
  return d;
}

/** Lazily rendered page thumbnail. */
export function Thumb({ proposalId, src, v, p, width = 120 }: { proposalId: string; src: string; v: number; p: number; width?: number }) {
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
    getSourceDoc(proposalId, src, v)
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
  }, [visible, proposalId, src, v, p, width]);

  return (
    <div ref={holder} className="thumb" style={{ width, height }}>
      {failed ? <span className="muted small">no preview</span> : <canvas ref={canvas} style={{ width, height }} />}
    </div>
  );
}
