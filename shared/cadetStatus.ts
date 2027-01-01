// The cadets' statuses (server/src/cadetStatus.ts): who is behind each number about the cadets - absent, exempt, near
// the notes' limit, before a committee... - divided into its categories. Wherever such a number is shown, a tap opens
// the same window (client/src/components/CadetStatus.tsx).

import { DISCIPLINE_NOTE_LIMIT } from './constants';

export const CADET_STATUS_KEYS = ['away', 'exempt', 'standing', 'committees', 'nearLimit', 'notes', 'noteTalks', 'discipline', 'experiences', 'company', 'talks', 'checks'] as const;
export type CadetStatusKey = (typeof CADET_STATUS_KEYS)[number];

export type StatusLight = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'gray';

/** each status: its name on a line (short: as one category among others), the screen that keeps it, and what is said
 * when nobody is in it */
export const CADET_STATUS: Record<CadetStatusKey, { label: string; short?: string; link: string; linkLabel: string; none: string }> = {
  away: { label: 'נעדרים', link: '/cadets', linkLabel: 'לכל הצוערים', none: 'אף צוער לא נעדר.' },
  exempt: { label: 'עם פטור בתוקף', short: 'פטורים בתוקף', link: '/cadets?exempt=1', linkLabel: 'לצוערים עם פטורים', none: 'אין פטורים בתוקף.' },
  standing: { label: 'בסיכון / במעקב', link: '/evaluations?view=watch', linkLabel: 'לתיקי ההערכה', none: 'אף צוער לא סומן בסיכון או במעקב.' },
  committees: { label: 'ועדות שממתינות להחלטה', link: '/evaluations?view=committee', linkLabel: 'לכל הוועדות', none: 'אין ועדות שממתינות להחלטה.' },
  nearLimit: { label: `עם ${DISCIPLINE_NOTE_LIMIT - 1} הערות משמעת ומעלה`, link: '/cadets?notes=1', linkLabel: 'לצוערים עם הערות משמעת', none: `אין צוערים עם ${DISCIPLINE_NOTE_LIMIT - 1} הערות משמעת ומעלה.` },
  notes: { label: 'הערות משמעת', link: '/cadets?notes=1', linkLabel: 'לצוערים עם הערות משמעת', none: 'אין צוערים עם הערות משמעת.' },
  noteTalks: { label: 'הערות משמעת בלי שיחה', link: '/cadets?notes=1', linkLabel: 'לצוערים עם הערות משמעת', none: 'על כל הערות המשמעת כבר התקיימה שיחה.' },
  discipline: { label: 'אירועי משמעת השבוע', link: '/procedures', linkLabel: 'לאי עמידה בנהלים', none: 'לא נרשמו אירועי משמעת.' },
  experiences: { label: 'התנסויות שמחכות למשוב', short: 'התנסויות', link: '/experiences', linkLabel: 'לכל ההתנסויות', none: 'אין התנסויות פתוחות בימים האלה.' },
  company: { label: 'ס\' מ"פ וקב"ט שמחכים למשוב', short: 'ס\' מ"פ וקב"ט', link: '/company', linkLabel: 'למסך המ"פ', none: 'אין ס\' מ"פ וקב"ט בימים האלה.' },
  talks: { label: 'שיחה אישית - מ"פ', link: '/staff-checks', linkLabel: 'למעקב על צוערים', none: 'אין צוערים.' },
  checks: { label: 'מעקב על צוערים', link: '/staff-checks', linkLabel: 'למעקב על צוערים', none: 'אין צוערים.' },
};

/** the cadets of no team, where a team is asked for */
export const NO_TEAM_ID = 0;

export interface CadetStatusRow {
  /** of its own, for the list (a cadet may be in it twice) */
  id: string;
  cadetId: number;
  name: string;
  teamName: string | null;
  /** what there is to say: until when, what for, which role */
  detail: string;
  /** what stands out in it */
  tag?: string;
  link: string;
}

/** one of the categories a status divides into */
export interface CadetStatusGroup {
  label: string;
  /** beside it: the team's commander */
  sub?: string;
  light: StatusLight;
  /** what is beside its name, where it is not how many rows it has ("8/12") */
  count?: string;
  rows: CadetStatusRow[];
  /** closed until it is asked for: what is already done */
  folded?: boolean;
}

export interface CadetStatusView {
  key: CadetStatusKey;
  light: StatusLight;
  /** its number, as it is on every screen */
  value: string;
  /** how many there are to speak of now - none: no line for it in the weekly and the briefing */
  n: number;
  groups: CadetStatusGroup[];
}
