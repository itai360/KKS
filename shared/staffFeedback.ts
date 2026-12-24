// The company commander's feedback on a staff member at the middle or the end of the cycle (משוב מ"פ על מפק"צ),
// as the course's form has it: the instructions and the scale, the staff member's details, the evaluation by axes
// (each sub-measure scored 0-5 with a word), and the summary of the feedback talk. A מפק"צ leads a team, so the
// form says צוות wherever the original said סגל - on the screen, in print and in Word alike.

export const FEEDBACK_TITLE = 'משוב מ״פ על מפק״צ';
export const FEEDBACK_INSTRUCTIONS_HEADING = 'הוראות למילוי';
export const FEEDBACK_INSTRUCTIONS =
  'הטופס מעריך את תפקוד המפק״צ בהיבטים המקצועיים, ההדרכתיים, הפיקודיים והניהוליים. דרג כל היגד ביחס לתפקודם של מפק״צים אחרים בענף, לפי הסולם הבא.';

export const FEEDBACK_SCALE: { score: number; meaning: string }[] = [
  { score: 5, meaning: 'מצטיין — תפקוד יוצא דופן ביחס למפק״צים בענף.' },
  { score: 4, meaning: 'טוב מאוד — תפקוד מעל הממוצע במידה ניכרת.' },
  { score: 3, meaning: 'תפקוד מעל הממוצע.' },
  { score: 2, meaning: 'תפקוד דומה לזה של מפק״צים אחרים בענף.' },
  { score: 1, meaning: 'תפקוד ברמה נמוכה ביחס למפק״צים בענף.' },
  { score: 0, meaning: 'לא רלוונטי לתפקוד המוערך.' },
];
export const feedbackMeaning = (s: number) => FEEDBACK_SCALE.find((x) => x.score === s)?.meaning.replace(/\.$/, '') ?? '';

/** how many criteria may get a 5, and how many a 4 */
export const SCORE_LIMITS: Record<number, number> = { 5: 5, 4: 10 };

export const FEEDBACK_RULES: string[] = [
  'ציון 5 ניתן ל־5 קריטריונים לכל היותר. ציון 4 ניתן ל־10 קריטריונים לכל היותר.',
  'ב. אם היגד אינו נוגע לתפקודו של המפק״צ, סמן 0 בשורה המתאימה.',
  'ג. התבסס על כלל המידע מתקופת ההערכה, ובהם תצפיות, אישורי תוכניות ותחקירים ומשובי מפקדים. הימנע מהטיה בעקבות אירוע יחיד או מקור מידע אחד.',
  'ד. תעד כיצד התקבל המשוב ואת הערות המוערך למשוב שניתן.',
  'ה. קבע יחד עם המוערך קווי פעולה לשיפור בהמשך. נסח אותם במונחים התנהגותיים.',
  'ו. לאחר השיחה, דווח לגורם ההדרכה בענף לצורך ריכוז חודשי של משובי המפק״צים, גישה למשובים וסיכום ביצוע. תייק את הטופס המאושר בתיק המפקד והעלה אותו למערכת ניהול הלמידה בארגון.',
  'ז. נסח משוב בונה שאפשר לתרגם לפעולות לשיפור ולפיתוח יכולות ומיומנויות.',
  'ח. בקש מהמוערך להכין מראש משוב רפלקטיבי על ביצועיו ותפקודו ולהביא אותו לשיחה המשותפת.',
];

export const FEEDBACK_PERIODS = ['mid', 'end'] as const;
export type FeedbackPeriod = (typeof FEEDBACK_PERIODS)[number];
export const PERIOD_LABELS: Record<FeedbackPeriod, string> = { mid: 'אמצע מחזור', end: 'סוף מחזור' };
/** the form's own heading: "משוב אמצע או סוף מחזור" - the one chosen */
export const FORM_HEADING = 'משוב אמצע או סוף מחזור';
export const periodHeading = (p: FeedbackPeriod) => `משוב ${PERIOD_LABELS[p]}`;

export const DETAILS_HEADING = '1. פרטי איש הצוות';
export interface FeedbackStaff {
  name: string;
  number: string;
  rank: string;
  role: string;
  branch: string;
}
export const FEEDBACK_STAFF_FIELDS: { key: keyof FeedbackStaff; label: string }[] = [
  { key: 'name', label: 'שם מלא' },
  { key: 'number', label: 'מס׳ אישי' },
  { key: 'rank', label: 'דרגה' },
  { key: 'role', label: 'תפקיד' },
  { key: 'branch', label: 'מדור / ענף' },
];
export const COURSE_LABEL = 'קורס';
export const MONTHS_LABEL = 'מספר חודשי שירות תחת פיקודך';

export const AXES_HEADING = '2. הערכה לפי צירים';
export const AXES_HEAD = ['ציר', 'מדדי משנה', 'הערכה מספרית', 'התייחסות מילולית'] as const;
export interface FeedbackAxis {
  key: string;
  title: string;
  items: string[];
}
export const FEEDBACK_AXES: FeedbackAxis[] = [
  {
    key: 'lead',
    title: 'מנהיגות',
    items: ['מעורר מוטיבציה בקרב צוותו.', 'יוצר קשר חיובי עם צוותו.', 'מגלה מאמצים לגיבוש הצוות.', 'נותן מענה לצורכי הצוות.', 'מייצג באופן ראוי את המערכת.', 'מהווה דוגמה אישית לצוות שתחתיו.'],
  },
  {
    key: 'pro',
    title: 'מקצועיות — הדרכה ומקצוע יחידתי',
    items: [
      'מגלה בקיאות בחומר המועבר בקורס.',
      'חולק את ניסיונו האישי והמקצועי עם צוותו.',
      'חונך את צוותו על משימותיהם באופן מלא.',
      'נותן משוב יעיל.',
      'מתעדכן בשינויים מקצועיים ביחידה שרלוונטיים לקורס ופועל בהתאם.',
      'מקדם פיתוח ועדכון של חומרי הקורס מיוזמתו.',
    ],
  },
  {
    key: 'values',
    title: 'ערכים',
    items: ['מקבל ביקורת ומפגין מאמץ לשיפור.', 'מתפקד ביעילות מול מצבים בלתי מוכרים.', 'מקפיד על משמעת ועל נוהלי המערך והקורס.', 'מגלה אחריות ועצמאות בהתנהלותו השוטפת מול משימותיו.'],
  },
  { key: 'sum', title: 'הערכה מסכמת', items: ['חוות דעת מפקד כוללת.'] },
];
export const axisKeys = (a: FeedbackAxis) => a.items.map((_, i) => `${a.key}.${i + 1}`);
export const FEEDBACK_ITEM_KEYS: string[] = FEEDBACK_AXES.flatMap(axisKeys);

export const TALK_HEADING = 'סיכום שיחת המשוב';
export const TALK_FIELDS = [
  { key: 'cadets', label: '3. התייחסות למשובי הצוערים' },
  { key: 'staffView', label: '4. התייחסות המפק״צ' },
  { key: 'summary', label: '5. סיכום המ״פ' },
  { key: 'tasks', label: '6. משימות לביצוע' },
] as const;
export type TalkKey = (typeof TALK_FIELDS)[number]['key'];
export const DATE_LABEL = 'תאריך';

export interface StaffFeedbackForm {
  period: FeedbackPeriod;
  staff: FeedbackStaff;
  course: string;
  months: string;
  scores: Record<string, number>;
  notes: Record<string, string>;
  cadets: string;
  staffView: string;
  summary: string;
  tasks: string;
  date: string;
}

export const emptyStaffFeedback = (): StaffFeedbackForm => ({
  period: 'mid',
  staff: { name: '', number: '', rank: '', role: '', branch: '' },
  course: '',
  months: '',
  scores: {},
  notes: {},
  cadets: '',
  staffView: '',
  summary: '',
  tasks: '',
  date: '',
});

/** a score more criteria got than the form allows (5 for 5 at most, 4 for 10 at most), or null */
export function overLimit(scores: Record<string, number>): { score: number; limit: number; count: number } | null {
  for (const [s, limit] of Object.entries(SCORE_LIMITS)) {
    const count = Object.values(scores).filter((v) => v === Number(s)).length;
    if (count > limit) return { score: Number(s), limit, count };
  }
  return null;
}
