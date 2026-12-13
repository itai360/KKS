// The course's debrief by subject (תחקור קורס): one document of what came up on a subject - logistics first -
// through the course, by date, week and training track (ציר): the events the debriefs told of, the points
// raised for the weekly, and the lessons. Made to pass on to the staff officers (גורמי מטה) who handle it.

export const COURSE_DEBRIEF_SUBJECTS = ['logistics'] as const;
export type CourseDebriefSubject = (typeof COURSE_DEBRIEF_SUBJECTS)[number];

export const COURSE_DEBRIEF_SUBJECT_LABELS: Record<CourseDebriefSubject, string> = { logistics: 'לוגיסטיקה' };

/** what an entry is: an event a debrief told of, a point for the weekly, a lesson */
export const ENTRY_TYPES = ['event', 'discussion', 'lesson'] as const;
export type CourseDebriefEntryType = (typeof ENTRY_TYPES)[number];
export const ENTRY_TYPE_LABELS: Record<CourseDebriefEntryType, string> = {
  event: 'אירועים מתחקירים',
  discussion: 'נקודות לדיון בשבועי',
  lesson: 'לקחים',
};

export interface CourseDebriefEntry {
  /** where it is kept: "d:12" a debrief item, "a:12:improve:0" a debrief's answer, "w:7" a weekly point, "l:3" a lesson */
  key: string;
  type: CourseDebriefEntryType;
  date: string;
  weekId: number | null;
  trackId: number | null;
  trackName: string | null;
  text: string;
  /** a word more: the weekly's decision, the question it answered */
  detail: string;
  /** where it came from: "תחקיר מארס", "שבועי" */
  source: string;
  /** the page it is on */
  link: string | null;
}

export interface CourseDebriefDoc {
  subject: CourseDebriefSubject;
  /** the course's weeks, in their order */
  weeks: { id: number; name: string; startDate: string; endDate: string }[];
  /** by date */
  entries: CourseDebriefEntry[];
}

// a word as a word, with the letters that join it in front (ו, ה, ב, ל, מ, ש, כ)
const L = 'א-ת';
const word = (stems: string, whole = false) => new RegExp(`(?:^|[^${L}])[ובהלמשכ]{0,2}(?:${stems})${whole ? `(?![${L}])` : ''}`);

/** what tells of each subject: its words */
const SUBJECT_WORDS: Record<CourseDebriefSubject, RegExp[]> = {
  logistics: [
    word('לוגיסט|ציוד|הצטייד|אפסנא|תחמוש|הסע|שינוע|הובל|העמס|פריק|מזו[נן]|ארוח|מטבח|ביגוד|לינ[הת]|אוהל|מחנאו|גנרטור|דלק|ג.?ריק[נן]|מחס[נן]|משאית|אוטובוס'),
    word('מים|מנות|שק"?ש|שקי שינה|אוכל|הזנה|שתי?יה|נהג|נהגים|קרונ[יו]ת', true),
    // "הרכב" is mostly a team's make-up: a vehicle without the ה
    new RegExp(`(?:^|[^${L}])[ובלמש]{0,2}רכב(?:ים)?(?![${L}])`),
  ],
};

/** the text tells of the subject */
export const tellsOf = (subject: CourseDebriefSubject, text: string) => SUBJECT_WORDS[subject].some((re) => re.test(text));

/** the debrief form questions that are the subject's whatever they say ("לוגיסטיקה, משאבים וכוח אדם") */
export const SUBJECT_QUESTIONS: Record<CourseDebriefSubject, string[]> = { logistics: ['logistics'] };

/** the form questions whose answers are lessons (what to keep, what to improve) */
export const LESSON_QUESTIONS = ['sustain', 'improve', 'unsolved'];
