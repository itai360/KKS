// The company commander's instruction observation of a staff member (תצפית הדרכה), as the course's form has
// it: who observed and who was observed, the lesson, six parts of statements each scored 0-5 with a note,
// the summary (the observed one's reflection, the observer's strengths and what to strengthen) and the
// appendix on giving the feedback. The text is the form's, with צוות
// wherever it said סגל (as in shared/staffFeedback.ts).

import type { StaffFeedbackForm } from './staffFeedback';

export const OBSERVATION_TITLE = 'תצפית הדרכה';

export interface PersonDetails {
  name: string;
  rank: string;
  /** מ"א - the personal number */
  number: string;
  role: string;
}
export const PERSON_FIELDS: { key: keyof PersonDetails; label: string }[] = [
  { key: 'name', label: 'שם מלא' },
  { key: 'rank', label: 'דרגה' },
  { key: 'number', label: 'מ״א' },
  { key: 'role', label: 'תפקיד' },
];

export const OBSERVER_HEADING = 'א. פרטי המתצפת / ממלא הדו״ח';
export const STAFF_HEADING = 'ב. פרטי איש הצוות';
export const LESSON_HEADING = 'ג. פרטים על המשימה ההדרכתית';
export const LESSON_FIELDS = [
  { key: 'lessonType', label: 'סוג השיעור' },
  { key: 'date', label: 'תאריך' },
  { key: 'place', label: 'מקום' },
] as const;

export const INSTRUCTIONS_HEADING = 'הוראות למילוי';
export const INSTRUCTIONS =
  'סמן בכל שורה באיזו מידה ההיגד מתאר את תפקוד המדריך בתצפית. אם ההיגד אינו נוגע למופע הנצפה, סמן 0. השתמש בעמודת ההערות לתיעוד דוגמאות מהתצפית.';

export const SCORES = [0, 1, 2, 3, 4, 5] as const;
export type Score = (typeof SCORES)[number];
/** the scale, from the top */
export const SCALE: { score: Score; meaning: string }[] = [
  { score: 5, meaning: 'מתקיים ברמה גבוהה מאוד / מיטבית' },
  { score: 4, meaning: 'מתקיים היטב' },
  { score: 3, meaning: 'מתקיים ברמה בסיסית / מספקת' },
  { score: 2, meaning: 'מתקיים באופן חלקי' },
  { score: 1, meaning: 'לא מתקיים / חלש מאוד' },
  { score: 0, meaning: 'לא רלוונטי' },
];
/** the colour class of a score, or of an average rounded to the nearest score ("s4"); none for nothing */
export const scoreTone = (n: number | null | undefined) => (n === null || n === undefined ? '' : `s${Math.min(5, Math.max(0, Math.round(n)))}`);
export const scoreMeaning = (s: number) => SCALE.find((x) => x.score === s)?.meaning ?? '';

export interface ObservationPart {
  key: string;
  title: string;
  keywords: string;
  items: string[];
}

export const OBSERVATION_PARTS: ObservationPart[] = [
  {
    key: 'a',
    title: 'חלק א׳ — מבנה השיעור',
    keywords: 'מילות מפתח — הצגת השיעור והמטרה, מבנה הגיוני (פתיחה, גוף וסיום), יצירת עניין, סיכומי ביניים, עמידה בזמנים, דינמיות וגמישות',
    items: [
      'הפתיחה ממקדת את הנושא, יוצרת עניין, מציגה את מטרת השיעור, ממחישה את הצורך בלימוד הנושא ורותמת את החניכים לשיעור או למשימה.',
      'גוף השיעור ממצה, מובן ומעורר עניין. הוא כולל סיכומי ביניים, מעודד שאלות, מאפשר למידה מטעויות ומשלב דוגמאות וסיפורים רלוונטיים.',
      'הסיכום תמציתי, מאפשר עיבוד של התכנים ומתייחס לעיקרי השיעור.',
      'השיעור מתוכנן היטב, מאורגן ושיטתי, ומנוהל לפי לוח הזמנים המתוכנן במערך השיעור.',
      'השיעור מתנהל לאור מטרתו.',
      'המדריך מתאים את המבנה והתכנים בזמן אמת לצורכי החניכים, לקצב הבנת החומר, לגורמים סביבתיים ולשינויים בלוח הזמנים.',
    ],
  },
  {
    key: 'b',
    title: 'חלק ב׳ — תקשורת',
    keywords:
      'מילות מפתח — טכניקות מסירה, כניסה והופעה, קשר עין, שפה וניסוח, תנועה (ידיים וגוף), קול ודיבור (עוצמה, אינטונציה ושטף), אסרטיביות, הפעלת חניכים, הצגת שאלות, וידוא הבנה ותגובה לחניכים',
    items: [
      'המדריך מגלה אסרטיביות ושליטה בניהול השיעור.',
      'המדריך יוצר אווירה לימודית חיובית בכיתה.',
      'שפת הגוף תורמת להעברת המסרים.',
      'המדריך מפעיל את החניכים ביעילות, שואל שאלות ידע וחשיבה, מפתח שיחה ודיון, מעורר סקרנות, מאתגר, מוודא הבנה ומגיב לחניכים באופן שקול וענייני.',
    ],
  },
  {
    key: 'c',
    title: 'חלק ג׳ — אמצעים ושיטות הדרכה',
    keywords: 'מילות מפתח — שימוש בכלים טכנולוגיים, התאמת כלי עזר לתוכן',
    items: ['נעשה שימוש בעזרים מתאימים לשיעור.', 'העזרים איכותיים ותורמים להבנה ולהטמעת התכנים.', 'המדריך עושה שימוש מושכל בעזרים.', 'נעשה שימוש בשיטות הוראה מגוונות.'],
  },
  {
    key: 'd',
    title: 'חלק ד׳ — הערכה מקצועית',
    keywords: 'מילות מפתח — ידע קודם נדרש, יסודיות',
    items: ['המדריך מגלה בקיאות מקצועית.', 'התכנים נכונים ומדויקים מקצועית ותורתית.', 'המדריך מרחיב ומעשיר מניסיונו המקצועי.'],
  },
  {
    key: 'e',
    title: 'חלק ה׳ — עבודה עצמית וחניכה',
    keywords: 'מילות מפתח — מדידה, גיוון פדגוגי',
    items: ['תדריך מקיף ומפורט לביצוע המשימה ווידוא הבנתה.', 'בקרה על ביצוע המשימה.', 'גורם חונך מלווה אישית חניכים מתקשים.', 'גורם חונך מלווה אישית חניכים מתקדמים.'],
  },
  {
    key: 'f',
    title: 'חלק ו׳ — הערכה כללית',
    keywords: 'מילות מפתח — תפוקות',
    items: ['באיזו מידה השיעור השיג את מטרותיו ונוהל ביעילות?', 'באיזו מידה התפתחה אווירת למידה בכיתה?'],
  },
];
export const ITEMS_HEAD = ['נושאים להערכה', 'ציון', 'הערות'] as const;

/** every statement's key: "<part>.<n>" from 1 */
export const ITEM_KEYS: string[] = OBSERVATION_PARTS.flatMap((p) => p.items.map((_, i) => `${p.key}.${i + 1}`));

export const SUMMARY_HEADING = 'סיכום התצפית';
export const REFLECTION_LABEL = 'התייחסות הנחנך — שני דברים עיקריים שעלו ברפלקציה העצמית לאחר התצפית';
export const OBSERVER_VIEW_LABEL = 'התייחסות החונך';
export const STRENGTHS_LABEL = 'חוזקות';
export const IMPROVE_LABEL = 'תופעות שנדרשות לחיזוק';
export const PHENOMENON_LABEL = 'תופעה';
export const EXAMPLES_LABEL = 'דוגמאות';
export const TODO_LABEL = 'לביצוע';
export const FREE_LABEL = 'סיכום חופשי';

export const APPENDIX_HEADING = 'נספח — דגשים להעברת משוב';
export const APPENDIX: string[] = [
  'חשבו על מטרת המשוב לפני השיחה. מה השורה התחתונה, ואילו דגשים תרצו להעביר לאיש הצוות?',
  'בססו קריטריונים ברורים להצלחה. הסבירו לאיש הצוות מה היעד הנדרש, היכן הוא נמצא כעת ומה ייחשב להצלחה.',
  'תנו לאיש הצוות כלים להתקדם. הציעו דרכי פעולה שיוכל ליישם ופרטו את הציפיות לשיפור המיומנויות והיכולות הנדרשות לעבודה.',
  'ודאו שאיש הצוות מבין מה נדרש ממנו, מה הצעד הבא ואיך נראית התוצאה הרצויה. הגדירו מראש באילו מופעים נוספים תמדדו את מגמת השיפור.',
  'חברו את המשוב לשגרת העבודה של איש הצוות, כדי שיכיר את המשוב, יבין את מטרתו ויוכל להתקדם בעזרתו.',
  'בקשו מאיש הצוות לחזור במילותיו על המסקנות כדי לוודא שהבין את המשוב.',
  'הרמה הממונה תנהל את המשוב ותתחום אותו לכחצי שעה. תנו לאיש הצוות הזדמנות להביע את דעתו על הדברים שנאמרו.',
  'קיימו את המשוב בסביבה שקטה וניטרלית, ללא הפרעות.',
  'מסרו משוב ישיר שמשקף את המצב ככל הניתן. ריכוך יתר של אמירות מקצועיות, למשל בשיטת הסנדוויץ׳, עלול לטשטש את המסרים החשובים להמשך.',
  'תייקו את משוב התצפית בתיק המפקד והעלו אותו לנאט״א או למערכת ניהול הלמידה בארגון.',
];

export interface Phenomenon {
  phenomenon: string;
  examples: string;
}

/** what is filled in on the form */
export interface ObservationForm {
  observer: PersonDetails;
  staff: PersonDetails;
  lessonType: string;
  date: string;
  place: string;
  /** a statement's score, by its key - missing while not scored */
  scores: Record<string, Score>;
  notes: Record<string, string>;
  /** the observed one's two main points */
  reflection: [string, string];
  strengths: [Phenomenon, Phenomenon];
  strengthsTodo: string;
  improve: [Phenomenon, Phenomenon];
  improveTodo: string;
  free: string;
}

/** what the company commander writes on a staff member: an instruction observation, or the feedback at the
 * middle or the end of the cycle (shared/staffFeedback.ts) */
export const STAFF_REVIEW_KINDS = ['observation', 'feedback'] as const;
export type StaffReviewKind = (typeof STAFF_REVIEW_KINDS)[number];
export const STAFF_REVIEW_LABELS: Record<StaffReviewKind, string> = { observation: 'תצפית הדרכה', feedback: 'משוב אמצע / סוף מחזור' };

interface StaffReviewBase {
  id: number;
  staffId: number;
  staffName: string;
  /** the mean of the statements scored 1-5 (0 is "not relevant"), or null */
  average: number | null;
  createdAt: string;
  updatedAt: string;
  updatedByName: string | null;
}
export type StaffObservation = StaffReviewBase & ({ kind: 'observation'; form: ObservationForm } | { kind: 'feedback'; form: StaffFeedbackForm });

const emptyPerson = (): PersonDetails => ({ name: '', rank: '', number: '', role: '' });
const emptyPhen = (): Phenomenon => ({ phenomenon: '', examples: '' });
export const emptyObservation = (): ObservationForm => ({
  observer: emptyPerson(),
  staff: emptyPerson(),
  lessonType: '',
  date: '',
  place: '',
  scores: {},
  notes: {},
  reflection: ['', ''],
  strengths: [emptyPhen(), emptyPhen()],
  strengthsTodo: '',
  improve: [emptyPhen(), emptyPhen()],
  improveTodo: '',
  free: '',
});

/** the mean of the scores given 1-5 among these keys (0 - not relevant - is left out), to one decimal */
export function scoreAverage(scores: Record<string, number>, keys: string[] = ITEM_KEYS): number | null {
  const vals = keys.map((k) => scores[k]).filter((v): v is number => typeof v === 'number' && v > 0);
  if (!vals.length) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

export const partKeys = (p: ObservationPart) => p.items.map((_, i) => `${p.key}.${i + 1}`);

// ---------------- the experiences that are the company commander's ----------------

/** ס' מ"פ (also written סמ"פ, סמפ) and קב"ט: the company roles the company commander follows directly */
const COMPANY_ROLE = /(?:^|[\s\-(])(?:ס['׳]?\s?מ["״]?פ|סמ["״]?פ|קב["״]?ט)(?=$|[\s\-)])/;
export const isCompanyRole = (label: string) => COMPANY_ROLE.test(label.trim());
