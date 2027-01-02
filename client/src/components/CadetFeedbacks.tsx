// A cadet's mid and end feedback (server: cadetFeedback.ts) in their evaluation file: written in the course's
// format - as the feedback after an experience - by the team commander or the company commander, and given to
// the cadet as a Word file in the course's format (shared/feedbackDocx.ts), its heading from the settings.

import { useState } from 'react';
import { fmtDateIL } from '@shared/dates';
import { scoreBand } from '@shared/experienceFeedback';
import { docHeading, DOCX_TYPE, FEEDBACK_DOC_TITLES, feedbackDocName, feedbackDocx } from '@shared/feedbackDocx';
import type { CadetFeedback, CadetFeedbackKind, EvaluationFile } from '@shared/types';
import { ask } from './Confirm';
import { FeedbackFormDialog, type FeedbackSpec } from './ExperienceFeedback';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { api } from '../lib/api';
import { shareOrSave } from '../lib/download';
import { GAP, todayKey } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';

const KINDS: CadetFeedbackKind[] = ['mid', 'end'];

/** the mid or end feedback of the cadet of a file, as its dialog writes it - here and from the staff's checklist */
export function cadetFeedbackSpec(file: EvaluationFile, kind: CadetFeedbackKind, onChange: (f: EvaluationFile['feedbacks']) => void): FeedbackSpec {
  const c = file.cadet;
  const f = (file.feedbacks ?? { mid: null, end: null })[kind];
  return {
    title: `${FEEDBACK_DOC_TITLES[kind]} - ${c.fullName}`,
    head: [
      { label: 'שם הצוער', value: c.fullName },
      { label: 'צוות', value: c.teamName ?? '-' },
      { label: 'תאריך המשוב', value: fmtDateIL(f?.givenOn ?? todayKey()), mono: true },
    ],
    draftKey: `cadet-feedback:${c.id}:${kind}`,
    initial: f ? { form: f.form, score: f.score } : null,
    scoreLabel: 'ציון',
    save: async (body) => {
      onChange(await api.put<EvaluationFile['feedbacks']>(`/api/cadets/${c.id}/feedbacks/${kind}`, body));
      emitLocalChange('cadets');
    },
    saved: `ה${FEEDBACK_DOC_TITLES[kind]} נשמר - אפשר להוריד אותו כקובץ Word ולתת לצוער`,
  };
}

export function CadetFeedbacksCard({ file, onChange }: { file: EvaluationFile; onChange: (f: EvaluationFile['feedbacks']) => void }) {
  const { settings, readOnly } = useSession();
  const toast = useToast();
  const [writing, setWriting] = useState<CadetFeedbackKind | null>(null);
  const c = file.cadet;
  const feedbacks = file.feedbacks ?? { mid: null, end: null };

  const word = (kind: CadetFeedbackKind, f: CadetFeedback | null) => {
    const bytes = feedbackDocx({ kind, heading: docHeading(settings), cadetName: c.fullName, topic: c.teamName ?? '', date: fmtDateIL(f?.givenOn ?? todayKey()), form: f?.form ?? null, score: f?.score ?? null });
    void shareOrSave(feedbackDocName(c.fullName, '', kind), new Blob([bytes as BlobPart], { type: DOCX_TYPE }));
  };
  const remove = async (kind: CadetFeedbackKind) => {
    if (!(await ask({ title: `למחוק את ה${FEEDBACK_DOC_TITLES[kind]}?`, body: 'מה שנכתב בו יימחק.', confirm: 'מחיקה', danger: true }))) return;
    try {
      onChange(await api.del<EvaluationFile['feedbacks']>(`/api/cadets/${c.id}/feedbacks/${kind}`));
      emitLocalChange('cadets');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  const spec = (kind: CadetFeedbackKind) => cadetFeedbackSpec(file, kind, onChange);

  return (
    <div className="card cadet-feedbacks">
      <div className="card-head">
        <Icon name="message" />
        <h3 className="grow">משוב אמצע וסוף</h3>
      </div>
      <div className="card-body col gap-12">
        {KINDS.map((kind) => {
          const f = feedbacks[kind];
          const band = f ? scoreBand(f.score) : null;
          return (
            <div key={kind} className="cadet-feedback">
              <div className="row gap-6 wrap">
                <b className="small grow">{FEEDBACK_DOC_TITLES[kind]}</b>
                {f && band ? (
                  <span className={`badge t-${band.tone}`} title={`ציון ${f.score} מתוך 100 - ${band.label}`}>
                    <span className="mono">{f.score}</span>{GAP}{band.label}
                  </span>
                ) : (
                  <span className="badge">עוד לא נכתב</span>
                )}
              </div>
              {f && (
                <div className="tiny muted">
                  {f.byName ? `${f.byName}${GAP}` : ''}
                  {fmtDateIL(f.givenOn)}
                </div>
              )}
              <div className="row gap-6 wrap mt-8">
                {!readOnly && (
                  <button type="button" className={`btn btn-sm${f ? '' : ' btn-primary'}`} onClick={() => setWriting(kind)}>
                    <Icon name={f ? 'edit' : 'plus'} size={14} /> {f ? 'עריכה' : 'כתיבת משוב'}
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => word(kind, f)} title={f ? 'המשוב כקובץ Word בפורמט הקורס - לתת לצוער' : 'טופס ריק בפורמט הקורס, עם פרטי הצוער'}>
                  <Icon name="file" size={14} /> {f ? 'Docs / Word' : 'טופס ריק'}
                </button>
                {f && !readOnly && (
                  <button type="button" className="icon-btn" onClick={() => void remove(kind)} aria-label={`מחיקת ה${FEEDBACK_DOC_TITLES[kind]}`} title="מחיקה">
                    <Icon name="trash" size={15} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {writing && <FeedbackFormDialog spec={spec(writing)} onClose={() => setWriting(null)} />}
    </div>
  );
}
