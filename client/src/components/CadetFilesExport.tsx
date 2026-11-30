// The cadets' files for the course that follows this one (the קמ"נים course): one zip, a folder for each cadet -
// their evaluation file as a Word file (made as its own page makes it: FileDocument, docExport.ts), their mid and
// end feedback and the feedback after each experience, in the course's format (shared/feedbackDocx.ts). Made here,
// in the browser, from the files this user may open; handed on by whoever exports it.

import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { fmtDateIL } from '@shared/dates';
import { fileName } from '@shared/docx';
import { docHeading, feedbackDocName, feedbackDocx } from '@shared/feedbackDocx';
import type { EvaluationFile, EvaluationListItem } from '@shared/types';
import { zipStore } from '@shared/zip';
import { FileDocument } from './EvaluationFile';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Modal } from './ui';
import { api } from '../lib/api';
import { elementDocx } from '../lib/docExport';
import { shareOrSave } from '../lib/download';
import { useSession } from '../lib/session';

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** a folder's name as a zip can hold it: no slashes or the like */
const folder = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'צוער';

export function CadetFilesExport({ cadets }: { cadets: EvaluationListItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} disabled={!cadets.length} title='תיק לכל צוער - תיק ההערכה והמשובים - בקובץ אחד, להעברה לקורס המשלים (קמ"נים)'>
        <Icon name="download" /> תיקי החניכים לקורס המשלים
      </button>
      {open && <ExportDialog cadets={cadets} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExportDialog({ cadets, onClose }: { cadets: EvaluationListItem[]; onClose: () => void }) {
  const { settings } = useSession();
  const toast = useToast();
  // those who go on - not the ones who dropped out - unless chosen otherwise
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(cadets.filter((c) => c.status !== 'dropped').map((c) => c.cadetId)));
  const [current, setCurrent] = useState<EvaluationFile | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const busy = done !== null;
  const toggle = (id: number) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const all = chosen.size === cadets.length;

  const run = async () => {
    setError(null);
    setDone(0);
    const heading = docHeading(settings);
    const files: { name: string; data: Uint8Array }[] = [];
    try {
      const list = cadets.filter((c) => chosen.has(c.cadetId));
      for (const [i, c] of list.entries()) {
        const f = await api.get<EvaluationFile>(`/api/evaluations/${c.cadetId}`);
        // the file as its page makes its Word file: drawn off the screen for a moment
        flushSync(() => setCurrent(f));
        await frame();
        const el = holder.current?.querySelector<HTMLElement>('.eval-document');
        if (!el) throw new Error('לא הצלחתי להכין את תיק ההערכה');
        const dir = folder(`${f.cadet.fullName}${f.cadet.personalNumber ? ` ${f.cadet.personalNumber}` : ''}`);
        files.push({ name: `${dir}/${fileName(`תיק הערכה - ${f.cadet.fullName}`, 'docx')}`, data: elementDocx(el, `תיק הערכה - ${f.cadet.fullName}`) });
        for (const kind of ['mid', 'end'] as const) {
          const fb = f.feedbacks?.[kind];
          if (fb)
            files.push({
              name: `${dir}/${feedbackDocName(f.cadet.fullName, '', kind)}`,
              data: feedbackDocx({ kind, heading, cadetName: f.cadet.fullName, topic: f.cadet.teamName ?? '', date: fmtDateIL(fb.givenOn), form: fb.form, score: fb.score }),
            });
        }
        f.experiences
          .filter((x) => x.form)
          .forEach((x, n) => {
            const date = x.startDate === x.endDate ? fmtDateIL(x.startDate) : `${fmtDateIL(x.startDate)}-${fmtDateIL(x.endDate)}`;
            const name = feedbackDocName(f.cadet.fullName, x.role, 'experience').replace(/\.docx$/, n ? ` (${n + 1}).docx` : '.docx');
            files.push({ name: `${dir}/${name}`, data: feedbackDocx({ kind: 'experience', heading, cadetName: f.cadet.fullName, topic: x.role, date, form: x.form, score: x.score }) });
          });
        setDone(i + 1);
      }
      setCurrent(null);
      const zip = zipStore(files);
      await shareOrSave(fileName(`תיקי החניכים - ${settings.courseName}`, 'zip'), new Blob([zip as BlobPart], { type: 'application/zip' }));
      toast({ title: `${list.length === 1 ? 'תיק אחד הוכן' : `${list.length} תיקים הוכנו`} - קובץ zip עם תיקייה לכל צוער`, tone: 'green' });
      onClose();
    } catch (e) {
      setCurrent(null);
      setDone(null);
      setError((e as Error).message);
    }
  };

  return (
    <Modal
      title='תיקי החניכים לקורס המשלים'
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <span className="grow small muted" aria-live="polite">
            {busy ? `מכין ${done} מתוך ${chosen.size}...` : `${chosen.size} נבחרו`}
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            ביטול
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={busy || !chosen.size}>
            <Icon name="download" /> {busy ? 'מכין...' : 'הורדה'}
          </button>
        </>
      }
    >
      <p className="small muted">
        קובץ אחד עם תיקייה לכל צוער: תיק ההערכה, משוב האמצע והסוף והמשובים אחרי ההתנסויות - בקבצי Word, להעברה לקורס המשלים (קמ"נים). המידע רגיש: להעביר רק בערוץ המאושר.
      </p>
      <label className="row small mt-12">
        <input type="checkbox" checked={all} onChange={() => setChosen(all ? new Set() : new Set(cadets.map((c) => c.cadetId)))} disabled={busy} />
        <b>כל הצוערים</b>
      </label>
      <ul className="export-cadets">
        {cadets.map((c) => (
          <li key={c.cadetId}>
            <label className="row small">
              <input type="checkbox" checked={chosen.has(c.cadetId)} onChange={() => toggle(c.cadetId)} disabled={busy} />
              <span className="grow">{c.fullName}</span>
              <span className="tiny muted">{c.teamName ?? ''}</span>
              {c.status === 'dropped' && <span className="badge t-red">הודח/פרש</span>}
            </label>
          </li>
        ))}
      </ul>
      <ErrorBox error={error} />
      {/* the file being made, off the screen */}
      <div className="doc-offscreen" ref={holder} aria-hidden="true">
        {current && <FileDocument file={current} />}
      </div>
    </Modal>
  );
}
