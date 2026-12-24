import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { t } from '../shared/i18n/index.ts';
import { docsProblem, linksIn, MAX_DOCS, soleLink, type Doc } from '../shared/source.ts';
import { attachFile, attachUrl } from './api.ts';
import { FileText, Link, Plus, X } from 'lucide-react';
import { Button } from './ui/button.tsx';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Job = { name: string; read: () => Promise<Doc>; link?: string };

/** 新建课程时附的资料：用「+」选、粘贴、拖进来，或直接把网址写在文字里。读好了才加进来，读不了当场说原因。 */
export function useAttach(on: boolean) {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [reading, setReading] = useState('');
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const now = useRef<Doc[]>([]);
  /** 每份网页资料是从哪个网址读来的，同一个网址不重复读。 */
  const links = useRef(new Map<string, Doc>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const put = (next: Doc[]) => { now.current = next; setDocs(next); };

  /** 一份份读。有一份不行就停下，前面读好的留着。 */
  const run = async (jobs: Job[]) => {
    try {
      for (const { name, read, link } of jobs) {
        if (link && now.current.includes(links.current.get(link)!)) continue;
        if (now.current.length >= MAX_DOCS) throw new Error(t`最多添加 ${MAX_DOCS} 份资料`);
        setReading(name);
        const doc = await read();
        const next = [...now.current, doc];
        const problem = docsProblem(next);
        if (problem) throw new Error(problem);
        if (link) links.current.set(link, doc);
        put(next);
      }
    } finally {
      setReading('');
    }
  };
  /** 正在读的时候又加，排在后面。 */
  const add = (jobs: Job[]) => {
    setError('');
    const job = queue.current.catch(() => {}).then(() => run(jobs));
    queue.current = job;
    return job;
  };
  const web = (link: string): Job => ({ name: link, link, read: () => attachUrl(link).catch(e => { throw new Error(t`${link}：${text(e)}`); }) });
  const show = (job: Promise<unknown>) => void job.catch(e => setError(text(e)));
  const files = (list: Iterable<File>) => show(add([...list].map(f => ({
    name: f.name,
    read: async () => {
      if (!/^(image\/|application\/pdf$)/.test(f.type) && !/\.pdf$/i.test(f.name)) throw new Error(t`仅支持 PDF 和图片`);
      return attachFile(f);
    },
  }))));
  const dragging = (e: DragEvent) => on && e.dataTransfer.types.includes('Files');

  return {
    docs, reading, error, over, files,
    remove: (d: Doc) => { setError(''); put(now.current.filter(x => x !== d)); },
    /** 发送前把文字里的网址读进来，返回全部资料。 */
    withLinks: async (said: string) => {
      if (on) await add(linksIn(said).map(web));
      return now.current;
    },
    /** 粘贴文件，或单独一个网址，直接成为资料；其他文字照常粘贴。 */
    onPaste: (e: ClipboardEvent) => {
      if (!on) return;
      const said = e.clipboardData.getData('text/plain').trim();
      const link = soleLink(said);
      // 从表格、文档里复制文字时会同时带一张图，以文字为准
      if (link) show(add([web(link)]));
      else if (!said && e.clipboardData.files.length) files(e.clipboardData.files);
      else return;
      e.preventDefault();
    },
    drop: {
      onDragOver: (e: DragEvent) => { if (dragging(e)) { e.preventDefault(); setOver(true); } },
      onDragLeave: (e: DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
      onDrop: (e: DragEvent) => { setOver(false); if (dragging(e)) { e.preventDefault(); files(e.dataTransfer.files); } },
    },
  };
}
type Attach = ReturnType<typeof useAttach>;

export function Attached({ docs, reading, remove }: Attach) {
  if (!docs.length && !reading) return null;
  return (
    <ul className="docs" aria-label={t`资料`}>
      {docs.map((d, i) => {
        const image = d.kind === 'image' && d.parts[0].image;
        return (
          <li key={i} className={image ? 'picture' : undefined}>
            {image ? <img src={`data:${image.mediaType};base64,${image.data}`} alt={d.name} /> : <>{d.kind === 'pdf' ? <FileText /> : <Link />}<span title={d.name}>{d.name}</span></>}
            {d.kind === 'pdf' && <small>{t`${d.parts.length} 页`}</small>}
            <button type="button" aria-label={t`移除${d.name}`} onClick={() => remove(d)}><X /></button>
          </li>
        );
      })}
      {reading && <li className="reading" role="status"><span>{t`正在读取：${reading}`}</span></li>}
    </ul>
  );
}

export function AttachButton({ files, error }: Attach) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="attach">
      <Button type="button" variant="ghost" size="icon" aria-label={t`添加 PDF 或图片`} title={t`添加 PDF 或图片`} onClick={() => file.current!.click()}><Plus /></Button>
      <input ref={file} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple hidden onChange={e => {
        files([...e.target.files ?? []]);
        e.target.value = '';
      }} />
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
