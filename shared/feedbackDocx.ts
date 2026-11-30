// A feedback given to a cadet as a Word file, laid out as the course's format on paper: the classification and
// the heading (the course's own, from its settings), the title in a frame, the cadet with the experience (or the
// team) and the date in a table, the general reference, the points to keep and to improve - each "the point
// (ציר: its axis)" with what was seen under it - the legend with the score's band marked, the score and what it
// says. The same for the feedback after an experience and for the mid and end feedback (shared/docx.ts writes it
// the way Word reads Hebrew). A feedback not yet given comes as the same form with its details filled in.

import { docxFile, fileName, HEAD_FILL, MARK_FILL, PAGE_WIDTH, columns, cell, para, row, run, table } from './docx';
import { FEEDBACK_POINTS, POINT_LABELS, SCORE_BANDS, scoreBand, type ExperienceFeedbackForm, type FeedbackPoint, type PointKind } from './experienceFeedback';

export { DOCX_TYPE } from './docx';

/** after an experience, or the course's mid and end feedback (משוב אמצע, משוב סוף) */
export type FeedbackDocKind = 'experience' | 'mid' | 'end';

export const FEEDBACK_DOC_TITLES: Record<FeedbackDocKind, string> = { experience: 'משוב לאחר התנסות', mid: 'משוב אמצע', end: 'משוב סוף' };

/** the details' heads: the experience and its date - or, for mid and end, the team and the feedback's date */
const DETAIL_HEADS: Record<FeedbackDocKind, [string, string, string]> = {
  experience: ['שם הצוער', 'נושא ההתנסות', 'תאריך ההתנסות'],
  mid: ['שם הצוער', 'צוות', 'תאריך המשוב'],
  end: ['שם הצוער', 'צוות', 'תאריך המשוב'],
};

export interface FeedbackDocument {
  kind?: FeedbackDocKind;
  /** the course's heading (its settings): the classification line, and the heading's lines */
  heading?: { classification: string; lines: string[] };
  cadetName: string;
  /** the experience (the role, or a broad experience's type) - or the cadet's team */
  topic: string;
  /** its date, or its days, as the site writes them */
  date: string;
  /** null: not given yet - the form to fill in */
  form: ExperienceFeedbackForm | null;
  score: number | null;
}

/** the heading as the settings keep it: the classification, and the lines of the heading (none: the course's name) */
export function docHeading(s: { docClassification?: string; docHeader?: string; courseName: string }): { classification: string; lines: string[] } {
  const lines = (s.docHeader ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  return { classification: (s.docClassification ?? '').trim(), lines: lines.length ? lines : [s.courseName] };
}

/** a point as the format writes it: "נקודה לשימור: הנעת פקודים (ציר: מנהיגות - יעורר מוטיבציה)", what was seen under it */
function point(kind: PointKind, p: FeedbackPoint, first: boolean): string {
  const text = p.text.trim();
  const axis = p.axis.trim();
  return para(run(`${POINT_LABELS[kind]}: `, { bold: true }) + run(p.title.trim()) + (axis ? run(` (ציר: ${axis})`) : '') + (text ? run(`\n${text}`) : ''), {
    before: first ? 200 : 0,
    after: 120,
  });
}

/** an empty point, to write by hand or in Docs */
function blankPoint(kind: PointKind, first: boolean): string {
  return para(run(`${POINT_LABELS[kind]}: `, { bold: true }) + run('                              (ציר:                    )') + run('\n '), { before: first ? 200 : 0, after: 160 });
}

function body(d: FeedbackDocument): string {
  const kind = d.kind ?? 'experience';
  const band = d.score === null ? null : scoreBand(d.score);
  const details = columns(3);
  const legend = columns(SCORE_BANDS.length);
  const frame = [Math.round(PAGE_WIDTH * 0.5)];
  const form = d.form;
  const heading = d.heading;
  const legendTitle = kind === 'experience' ? 'מקרא הערכה להתנסות:' : 'מקרא הערכה:';
  const scoreTitle = kind === 'experience' ? 'ציון להתנסות: ' : 'ציון: ';
  return [
    ...(heading?.classification ? [para(run(`- ${heading.classification} -`, { bold: true }), { align: 'center', after: 120 })] : []),
    ...(heading?.lines.length ? heading.lines.map((l, i) => para(run(l, { bold: true }), { after: i === heading.lines.length - 1 ? 240 : 0 })) : []),
    // the title in its frame, in the middle of the page
    `<w:p><w:pPr><w:bidi/><w:spacing w:after="0"/></w:pPr></w:p>`,
    table(frame, [row([cell(frame[0], run(FEEDBACK_DOC_TITLES[kind], { bold: true, size: 14 }), { center: true })])]).replace('<w:tblBorders>', '<w:jc w:val="center"/><w:tblBorders>'),
    para('', { after: 200 }),
    table(details, [
      row(
        DETAIL_HEADS[kind].map((h, i) => cell(details[i], run(h, { bold: true }), { fill: HEAD_FILL, center: true })),
        true,
      ),
      row([d.cadetName, d.topic, d.date].map((v, i) => cell(details[i], run(v), { center: true }))),
    ]),
    // its words in a paragraph of their own, aligned to both sides - the heading above them is not stretched
    para(run('התייחסות כללית מילולית:', { bold: true }), { before: 280, after: 60, keepNext: true }),
    para(run(form ? form.general.trim() : '\n '), { align: form ? 'both' : undefined }),
    ...(['keep', 'improve'] as const).flatMap((k) =>
      form ? form[k].filter((p) => p.title.trim()).map((p, i) => point(k, p, i === 0)) : Array.from({ length: FEEDBACK_POINTS }, (_, i) => blankPoint(k, i === 0)),
    ),
    para(run(legendTitle, { bold: true }), { before: 280, keepNext: true }),
    table(legend, [
      row(
        SCORE_BANDS.map((b, i) => cell(legend[i], run(b.label, { bold: true, size: 10 }), { fill: b === band ? MARK_FILL : HEAD_FILL, center: true })),
        true,
      ),
      row(SCORE_BANDS.map((b, i) => cell(legend[i], run(b.range, { bold: b === band, size: 10 }), { fill: b === band ? MARK_FILL : undefined, center: true }))),
    ]),
    para(run(scoreTitle, { bold: true }) + (d.score === null ? '' : run(String(d.score), { bold: true, size: 13 }) + run(` (${band?.label})`)), { before: 280 }),
    ...(form?.scoreReason?.trim() ? [para(run(form.scoreReason.trim()), { before: 120, align: 'both' })] : []),
  ].join('');
}

/** the feedback as a .docx file */
export function feedbackDocx(d: FeedbackDocument): Uint8Array {
  return docxFile(`${FEEDBACK_DOC_TITLES[d.kind ?? 'experience']} - ${d.cadetName}`, body(d));
}

/** the file's name: the format, the cadet and the experience (or, for mid and end, the cadet alone) */
export const feedbackDocName = (cadetName: string, topic: string, kind: FeedbackDocKind = 'experience') =>
  fileName(kind === 'experience' ? `${FEEDBACK_DOC_TITLES[kind]} - ${cadetName} - ${topic}` : `${FEEDBACK_DOC_TITLES[kind]} - ${cadetName}`, 'docx');
