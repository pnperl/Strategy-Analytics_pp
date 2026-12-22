// Shared client-side export utilities for tables (CSV), structured logs/reports (JSON, Markdown/TXT),
// and charts (SVG or Canvas -> PNG).

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 150);
}

export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportCsv(filename: string, rows: Array<Array<unknown>>): void {
  const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
  triggerDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    filename.endsWith('.csv') ? filename : `${filename}.csv`
  );
}

export function exportJson(filename: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2);
  triggerDownload(
    new Blob([json], { type: 'application/json;charset=utf-8' }),
    filename.endsWith('.json') ? filename : `${filename}.json`
  );
}

export function exportTextReport(filename: string, text: string, mime = 'text/markdown;charset=utf-8'): void {
  triggerDownload(new Blob([text], { type: mime }), filename);
}

export function exportCanvasPng(canvas: HTMLCanvasElement, filename: string): void {
  canvas.toBlob((blob) => {
    if (!blob) return;
    triggerDownload(blob, filename.endsWith('.png') ? filename : `${filename}.png`);
  }, 'image/png');
}

export function exportSvgPng(svgEl: SVGSVGElement, filename: string, bgColor = '#0a0f1a'): void {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const rect = svgEl.getBoundingClientRect();
  const width = Math.max(320, Math.round(rect.width || Number(svgEl.getAttribute('width')) || 900));
  const height = Math.max(200, Math.round(rect.height || Number(svgEl.getAttribute('height')) || 420));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));

  const serialized = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  const img = new Image();
  img.onload = () => {
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      exportCanvasPng(canvas, filename);
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    triggerDownload(svgBlob, filename.replace(/\.png$/i, '') + '.svg');
  };
  img.src = url;
}
