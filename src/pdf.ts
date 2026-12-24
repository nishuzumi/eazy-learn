/**
 * 在浏览器里读 PDF 和图片，转成一段段的资料。只有本地版用（api.ts），用到时才下载。
 * PDF 是外面来的文件，所以放在浏览器里解析，不交给本机的 Node；扫描页也正好在这里画成图。
 */
import * as pdfjs from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { t } from '../shared/i18n/index.ts';
import { pageText, unreadable } from '../shared/pages.ts';
import { MAX_IMAGES, type Doc, type Picture } from '../shared/source.ts';

pdfjs.GlobalWorkerOptions.workerSrc = worker;
/** 中文等字体的编码表、标准字体和图片解码器，由本机服务提供。 */
const FILES = new URL('/api/pdfjs/', location.href).href;
/** 图的长边。再大模型也会缩小，只会更慢。 */
const EDGE = 1600;

const toPicture = (canvas: HTMLCanvasElement): Picture => ({ mediaType: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] });
function sheet(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const paint = canvas.getContext('2d', { willReadFrequently: true })!;
  paint.fillStyle = '#fff';
  paint.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, paint };
}

/** 整页都是一个颜色：空白页，不用认。 */
function plain(paint: CanvasRenderingContext2D, { width, height }: HTMLCanvasElement) {
  const { data } = paint.getImageData(0, 0, width, height);
  for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 60) return false;
  return true;
}

export async function readPdf(data: Uint8Array<ArrayBuffer>, name: string, url?: string): Promise<Doc> {
  const task = pdfjs.getDocument({ data, cMapUrl: `${FILES}cmaps/`, standardFontDataUrl: `${FILES}standard_fonts/`, wasmUrl: `${FILES}wasm/`, iccUrl: `${FILES}iccs/` });
  try {
    const pdf = await task.promise.catch((e: Error) => { throw new Error(e.name === 'PasswordException' ? t`PDF 已加密，请解除密码后添加` : t`PDF 无法读取，文件可能已损坏`); });
    if (pdf.numPages > 1000) throw new Error(t`PDF 最多 1000 页，请拆分后添加`);
    const parts: Doc['parts'] = [];
    let scanned = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      // 存进资料的出处，cited() 按这个写法认页码，不翻译
      const at = `第 ${n} 页`;
      const text = pageText((await page.getTextContent()).items);
      if (!unreadable(text)) parts.push({ at, text });
      else {
        const { width, height } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: EDGE / Math.max(width, height) });
        const { canvas, paint } = sheet(viewport.width, viewport.height);
        await page.render({ canvas, canvasContext: paint, viewport }).promise;
        if (!plain(paint, canvas)) {
          if (++scanned > MAX_IMAGES) throw new Error(t`扫描页最多 ${MAX_IMAGES} 页，请拆分后添加`);
          parts.push({ at, text: '', image: toPicture(canvas) });
        }
      }
      page.cleanup();
    }
    if (!parts.length) throw new Error(t`PDF 中没有可读取的内容`);
    return { name, kind: 'pdf', ...(url && { url }), parts };
  } finally {
    await task.destroy();
  }
}

/** 缩小并重新编码，顺便去掉照片里的拍摄地点等信息。 */
export async function readImage(file: Blob, name: string): Promise<Doc> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(t`图片无法读取，请使用 JPG、PNG 或 WebP`); });
  const scale = Math.min(1, EDGE / Math.max(bitmap.width, bitmap.height));
  const { canvas, paint } = sheet(bitmap.width * scale, bitmap.height * scale);
  paint.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { name, kind: 'image', parts: [{ at: name.slice(0, 60), text: '', image: toPicture(canvas) }] };
}
