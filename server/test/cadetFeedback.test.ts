// The mid and end feedback to a cadet: in the format of the feedback after an experience, written by the cadet's
// team commander or the company commander, kept in the evaluation file - and the Word file in the course's format.

import { inflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { docHeading, feedbackDocName, feedbackDocx } from '../../shared/feedbackDocx';
import type { EvaluationFile } from '../../shared/types';
import { setup, type Ctx } from './helpers';

let c: Ctx;
let cadet: number;
beforeEach(async () => {
  c = await setup();
  const teamId = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  cadet = (await c.cmd.post('/api/cadets', { firstName: 'דניאל', lastName: 'כהן', teamId })).body.cadet.id;
});

const feedback = (score = 88, patch: object = {}) => ({
  general: 'התקדם יפה מתחילת הקורס',
  keep: [{ title: 'הפעלת שיקול דעת', axis: 'המקצוע הצבאי - להחליט', text: 'החליט מהר גם בלי תמונה מלאה', trait: 'military.decide.1' }],
  improve: [{ title: 'האצלת סמכויות', axis: 'המקצוע הצבאי - להוביל', text: 'תכנן לבד', trait: 'military.lead.7' }],
  score,
  scoreReason: 'הציון משקף התקדמות עקבית לצד נקודות חידוד ברורות',
  ...patch,
});

/** the text of a .docx: its document part, unzipped, without its tags */
function docText(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  for (let i = 0; i < buf.length - 30; i++) {
    if (buf.readUInt32LE(i) !== 0x04034b50) continue;
    const nameLen = buf.readUInt16LE(i + 26);
    const extra = buf.readUInt16LE(i + 28);
    const size = buf.readUInt32LE(i + 18);
    const method = buf.readUInt16LE(i + 8);
    const name = buf.toString('utf8', i + 30, i + 30 + nameLen);
    if (name !== 'word/document.xml') continue;
    const data = buf.subarray(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size);
    const xml = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    return xml.replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"');
  }
  throw new Error('no document part');
}

describe('mid and end feedback', () => {
  it('written by the team commander or the company commander, kept in the file, written again, taken out', async () => {
    const file = async (who = c.s1) => (await who.get(`/api/evaluations/${cadet}`)).body as EvaluationFile;
    expect((await file()).feedbacks).toEqual({ mid: null, end: null });

    // another team's commander may not
    expect((await c.s2.put(`/api/cadets/${cadet}/feedbacks/mid`, feedback())).status).toBe(403);
    // the format's checks: a point's axis and how it shows, a score
    expect((await c.s1.put(`/api/cadets/${cadet}/feedbacks/mid`, feedback(88, { keep: [{ title: 'x', axis: '', text: '' }] }))).status).toBe(400);
    expect((await c.s1.put(`/api/cadets/${cadet}/feedbacks/other`, feedback())).status).toBe(404);

    const res = await c.s1.put(`/api/cadets/${cadet}/feedbacks/mid`, feedback());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.mid).toMatchObject({ kind: 'mid', score: 88, byName: 'מפק"צ 1', form: { general: 'התקדם יפה מתחילת הקורס', scoreReason: 'הציון משקף התקדמות עקבית לצד נקודות חידוד ברורות' } });
    expect(res.body.end).toBeNull();
    // in the file, for the company commander too
    expect((await file(c.cmd)).feedbacks.mid).toMatchObject({ score: 88 });

    // written again: one of each kind
    expect((await c.cmd.put(`/api/cadets/${cadet}/feedbacks/mid`, feedback(91))).body.mid).toMatchObject({ score: 91, byName: 'מפקד הקורס' });
    expect((await c.s1.put(`/api/cadets/${cadet}/feedbacks/end`, feedback(93))).body.end).toMatchObject({ kind: 'end', score: 93 });
    expect((await c.s2.del(`/api/cadets/${cadet}/feedbacks/mid`)).status).toBe(403);
    expect((await c.s1.del(`/api/cadets/${cadet}/feedbacks/mid`)).body).toMatchObject({ mid: null, end: { score: 93 } });
  });

  it('as a Word file in the course format: the heading, the title, the details, the points with their axes, the legend, the score and what it says', () => {
    const heading = docHeading({ docClassification: 'בלמ"ס', docHeader: 'בית הספר לדוגמה\nקורס לדוגמה', courseName: 'קורס' });
    expect(heading).toEqual({ classification: 'בלמ"ס', lines: ['בית הספר לדוגמה', 'קורס לדוגמה'] });
    expect(docHeading({ docClassification: '', docHeader: '', courseName: 'קורס קק"ס' }).lines).toEqual(['קורס קק"ס']);
    const f = feedback();
    const text = docText(feedbackDocx({ kind: 'mid', heading, cadetName: 'דניאל כהן', topic: 'צוות 1', date: '01.12.2026', form: { general: f.general, keep: f.keep, improve: f.improve, scoreReason: f.scoreReason }, score: 88 }));
    const order = ['- בלמ"ס -', 'בית הספר לדוגמה', 'קורס לדוגמה', 'משוב אמצע', 'שם הצוער', 'צוות', 'תאריך המשוב', 'דניאל כהן', 'צוות 1', '01.12.2026', 'התייחסות כללית מילולית:', 'התקדם יפה מתחילת הקורס'];
    let at = 0;
    for (const s of order) {
      const i = text.indexOf(s, at);
      expect(i, s).toBeGreaterThanOrEqual(0);
      at = i + s.length;
    }
    expect(text).toContain('נקודה לשימור: הפעלת שיקול דעת (ציר: המקצוע הצבאי - להחליט)');
    expect(text).toContain('נקודה לשיפור: האצלת סמכויות (ציר: המקצוע הצבאי - להוביל)');
    expect(text).toContain('מקרא הערכה:');
    expect(text).toContain('יוצא דופן לחיוב');
    expect(text).toContain('ציון: 88 (מצוין)');
    expect(text).toContain('הציון משקף התקדמות עקבית');
    expect(feedbackDocName('דניאל כהן', '', 'end')).toBe('משוב סוף - דניאל כהן.docx');
    // after an experience: its own heads
    const x = docText(feedbackDocx({ cadetName: 'דניאל כהן', topic: 'מ"מ בתרגיל', date: '01.12.2026', form: null, score: null }));
    expect(x).toContain('משוב לאחר התנסות');
    expect(x).toContain('נושא ההתנסות');
    expect(x).toContain('מקרא הערכה להתנסות:');
  });
});
