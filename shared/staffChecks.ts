// The staff's checklist for each cadet (server/src/staffChecks.ts): what a team commander does with each of their
// cadets through the course - a square each, marked once it happened. The graded checks (the assignments) need their grade: it
// goes into the cadet's evaluation file and into the course's grade sheet in Google (gradeSheet.ts).

/** a field of a square's form: what is written when it is marked */
export interface StaffCheckField {
  key: string;
  label: string;
  /** the question or the guidance beside it */
  hint?: string;
  /** a heading above it, opening a part of the form */
  part?: string;
}

export interface StaffCheckItem {
  key: string;
  label: string;
  /** marked with a grade: the grade's name in the evaluation file, and the column it goes in in the grade sheet */
  grade?: { item: string; column: string };
  /** what is written when it is marked - kept with the mark and shown in the evaluation file */
  fields: StaffCheckField[];
  /** the guidance at the head of its form (a talk's opening words, how long it takes) */
  guide?: string[];
  /** the mid or end feedback: its form is the feedback itself, in the evaluation file - saved, it marks the square */
  feedback?: 'mid' | 'end';
  /** follows the experiences screen: marked there (goals set, feedback given), these fields written from it */
  experience?: { fields: string[] };
}

const notes = (label = 'הערות'): StaffCheckField[] => [{ key: 'notes', label }];

/** שיחה אישית - מ"פ: the company commander's five minutes with each cadet, in the course's format */
const COMPANY_TALK_FIELDS: StaffCheckField[] = [
  { key: 'person', part: '1. האדם שמחוץ למדים', label: 'מגורים, משפחה, רקע ותחביבים', hint: '"ספר לי בקצרה על עצמך: מאיפה אתה, מי האנשים הקרובים אליך ומה אתה אוהב לעשות מחוץ לצבא?" - להקשיב לפרט שמייחד אותו.' },
  { key: 'path', part: '2. הדרך לקצונה', label: 'התפקיד שממנו הגיע והמניע האישי', hint: '"מאיזה תפקיד הגעת, ומה הסיבה האישית שבגללה רצית לצאת לקצונה?" - מעבר ל"להשפיע".' },
  { key: 'strength_challenge', part: '3. חוזקה ואתגר', label: 'חוזקה ואתגר', hint: '"מה החוזקה שאתה מביא איתך לצוות, ומה הכי מאתגר אותך כרגע בקורס?"' },
  { key: 'to_know', part: '4. מה חשוב שאדע כמפקד', label: 'מה חשוב שאדע', hint: '"מה חשוב לך שאדע עליך כדי להבין אותך טוב יותר?" - בלי ללחוץ לשתף.' },
  { key: 'summary', part: 'סיכום', label: 'סיכום השיחה', hint: '"יש משהו משמעותי שלא שאלתי עליו וחשוב לך לומר?" - ושיקוף אישי קצר.' },
  { key: 'remember', part: 'רישום קצר מיד בסיום', label: 'פרט אישי לזכור' },
  { key: 'motive', label: 'המניע לקצונה' },
  { key: 'key_strength', label: 'חוזקה מרכזית' },
  { key: 'follow', label: 'אתגר / נושא למעקב' },
  { key: 'next', label: 'פעולת המשך, אם נדרשת' },
];

export const STAFF_CHECK_ITEMS: StaffCheckItem[] = [
  { key: 'opening_talk', label: 'שיחת פתיחה', fields: [{ key: 'summary', label: 'עיקרי השיחה' }, { key: 'follow', label: 'נושאים למעקב' }] },
  {
    key: 'company_talk',
    label: 'שיחה אישית - מ"פ',
    fields: COMPANY_TALK_FIELDS,
    guide: [
      'שיחת היכרות אישית - 5 דקות. פתיחה: "חשוב לי להכיר באופן אישי כל אחד מהצוערים בפלוגה. יש לנו חמש דקות, ואני רוצה לשמוע קצת עליך - לא רק על השירות שלך."',
      'הצוער מדבר רוב הזמן. השאלות הן מסגרת, לא רשימת חובה - כשעולה משהו משמעותי, עדיף להעמיק בו. נושא מורכב מצריך שיחת המשך; עניין דחוף לא דוחים בגלל מגבלת הזמן.',
    ],
  },
  {
    key: 'experience_plan',
    label: 'א.ת התנסות',
    fields: [{ key: 'experience', label: 'ההתנסות' }, { key: 'goals', label: 'המטרות שנקבעו' }, { key: 'notes', label: 'הערות נוספות' }],
    experience: { fields: ['experience', 'goals'] },
  },
  {
    key: 'experience_feedback',
    label: 'משוב לאחר התנסות',
    fields: [{ key: 'experience', label: 'ההתנסות' }, { key: 'main', label: 'עיקרי המשוב' }, { key: 'notes', label: 'הערות נוספות' }],
    experience: { fields: ['experience', 'main'] },
  },
  { key: 'command_concept', label: 'תפיסת פיקוד בוסרית', fields: [{ key: 'main', label: 'עיקרי התפיסה' }, { key: 'impression', label: 'התרשמות' }] },
  { key: 'why_israel', label: 'למה דווקא ישראל', grade: { item: 'ציון למה דווקא ישראל', column: 'ציון למה דווקא ישראל' }, fields: notes('התרשמות מהמטלה') },
  { key: 'sifra_assignment', label: 'בדיקת מטלה ספרא וסייפא', grade: { item: 'ציון ספרא סייפא', column: 'ציון ספרא סייפא' }, fields: notes('התרשמות מהמטלה') },
  { key: 'mid_socio', label: 'הורדת סוציומטרי אמצע', fields: [{ key: 'findings', label: 'ממצאים עיקריים' }, { key: 'follow', label: 'נושאים למעקב' }] },
  { key: 'mid_feedback_written', label: 'כתבתי משוב אמצע', fields: [], feedback: 'mid' },
  { key: 'mid_feedback', label: 'הורדת משוב אמצע', fields: notes('איך הצוער קיבל את המשוב') },
  { key: 'end_socio', label: 'הורדת סוציומטרי סוף', fields: [{ key: 'findings', label: 'ממצאים עיקריים' }, { key: 'follow', label: 'נושאים למעקב' }] },
  { key: 'end_feedback_written', label: 'כתבתי משוב סוף', fields: [], feedback: 'end' },
  { key: 'end_feedback', label: 'הורדת משוב סוף', fields: notes('איך הצוער קיבל את המשוב') },
];

/** what was written in a square's form, its fields only, each trimmed - those left empty dropped */
export function staffCheckData(item: StaffCheckItem, raw: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of item.fields) {
    const v = raw?.[f.key];
    if (typeof v === 'string' && v.trim()) out[f.key] = v.trim();
  }
  return out;
}

export const staffCheckItem = (key: string) => STAFF_CHECK_ITEMS.find((i) => i.key === key) ?? null;

/** the details of the evaluation file a talk can tell: filled there when still empty */
export const TALK_DETAILS = { city: 'עיר מגורים', unit: 'מערך', militaryPath: 'מסלול צבאי' } as const;
export type TalkDetails = Partial<Record<keyof typeof TALK_DETAILS, string>>;

const plain = (line: string) =>
  line
    .replace(/[*_#>|`]/g, '')
    .replace(/^[\s\-–•·]+/, '')
    .replace(/^\d+\s*[.)]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
const headWords = (x: string) => plain(x).replace(/[:|]/g, '').replace(/\s*\|.*$/, '').trim();

/**
 * A whole text written in the form's own headings (as the course's document of a talk is): each part's text under
 * its field - a part's heading ("1. האדם שמחוץ למדים") or a field's name ("פרט אישי לזכור:"), its words on the
 * same line or the lines after it, up to the next heading. What comes before any heading is not kept.
 */
export function splitByHeadings(item: StaffCheckItem, text: string): Record<string, string> {
  const marks: { key: string; name: string }[] = [];
  for (const f of item.fields) {
    if (f.part) marks.push({ key: f.key, name: headWords(f.part) });
    marks.push({ key: f.key, name: headWords(f.label) });
  }
  marks.sort((a, b) => b.name.length - a.name.length);
  const out: Record<string, string[]> = {};
  let at: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = plain(raw);
    if (!line) continue;
    const hit = marks.find((m) => line === m.name || line.startsWith(`${m.name}:`) || line.startsWith(`${m.name} :`) || line.startsWith(`${m.name} |`) || line.startsWith(`${m.name} -`));
    if (hit) {
      at = hit.key;
      const rest = line.slice(hit.name.length).replace(/^\s*[:|\-]\s*/, '').trim();
      if (rest) (out[at] ??= []).push(rest);
      continue;
    }
    if (at) (out[at] ??= []).push(line);
  }
  return staffCheckData(item, Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n')])));
}

/** the file's details a talk sorted into the form tells plainly, without Claude: the unit ("במערך ברק"), the city
 * ("בן 21, מרעננה", "גר בחיפה") and the roles before the course (its line in the path to officership) */
export function talkDetailsLocal(data: Record<string, string>): TalkDetails {
  const all = Object.values(data).join('\n');
  const out: TalkDetails = {};
  const unit = /(?:במערך|מערך|ביחידת)\s*[:\-]?\s*([א-ת"'\-]+(?: [א-ת"'\-]+)?)(?=[\s,.;()]|$)/.exec(all);
  if (unit) out.unit = unit[1].trim();
  const person = data.person ?? '';
  const city = /(?:גר|גרה|מתגורר|מתגוררת)\s+ב([א-ת\-]+(?: [א-ת\-]+)?)(?=[,.;\n]|$)/.exec(person) ?? /(?:^|[,:]\s*)מ([א-ת][א-ת\-]{2,}(?: [א-ת\-]+)?)(?=[.,;\n])/.exec(person);
  if (city) out.city = city[1].trim();
  const role = (data.path ?? '').split('\n').find((l) => /תפקיד/.test(l));
  if (role) out.militaryPath = role.replace(/^[^:]*תפקיד[^:]*:\s*/, '').trim();
  return out;
}
