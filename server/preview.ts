import type { PreviewDrawing } from './types.ts';

/** Preview targets stay on the computer running Office, on a separate port. */
export function localPreviewUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 1024) return;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname) ||
        !url.port || url.port === '3000' || url.username || url.password) return;
    return url.href;
  } catch { return; }
}

export function previewAnnouncement(text: unknown): string | undefined {
  if (typeof text !== 'string') return;
  const line = text.match(/^OFFICE_PREVIEW:[ \t]*(\S+)[ \t]*\r?$/m);
  return localPreviewUrl(line?.[1]);
}

export function previewDrawing(value: unknown): PreviewDrawing {
  const drawing = value as PreviewDrawing | undefined;
  if (!drawing || !Number.isInteger(drawing.width) || !Number.isInteger(drawing.height) ||
      drawing.width < 1 || drawing.width > 8192 || drawing.height < 1 || drawing.height > 8192 ||
      !Array.isArray(drawing.strokes) || drawing.strokes.length > 20 ||
      drawing.strokes.some(stroke => !Array.isArray(stroke) || !stroke.length || stroke.length > 80 ||
        stroke.some(point => !Array.isArray(point) || point.length !== 2 ||
          point.some(coordinate => !Number.isInteger(coordinate) || coordinate < 0 || coordinate > 1000)))) {
    throw new Error('Invalid preview drawing.');
  }
  return { width: drawing.width, height: drawing.height, strokes: drawing.strokes };
}
