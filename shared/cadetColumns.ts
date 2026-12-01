// The columns of a cadet list (a spreadsheet's head row, or the head of a pasted table): the cadet's own details -
// name, personal number, phone, team - and the contact for an emergency (כתובת למקרה אסון): who, their relation,
// their phone and the address. One reading for the file import (server/src/sheets.ts) and the paste import
// (server/src/cadets.ts).
//
// A list often has its columns in groups, titled in the row above ("פרטי הצוער", "כתובת למקרה אסון"): then the
// cadet's details are only those under the cadet's group, and the contact's those under the contact's - a "שם"
// there is the contact's name, not the cadet's. Without groups, the contact's columns are found around its
// "קרבה": the name just before it, the phone after it.

export type CadetColumn = 'first' | 'last' | 'full' | 'pn' | 'phone' | 'team' | 'cName' | 'cRelation' | 'cPhone' | 'cAddress';

/** how a normalized list titles each column (the file import writes these, the paste import reads them) */
export const COLUMN_TITLES: Record<CadetColumn, string> = {
  first: 'שם פרטי',
  last: 'שם משפחה',
  full: 'שם מלא',
  pn: 'מספר אישי',
  phone: 'טלפון',
  team: 'צוות',
  cName: 'שם איש קשר',
  cRelation: 'קרבה',
  cPhone: 'טלפון איש קשר',
  cAddress: 'כתובת למקרה אסון',
};

const TITLES: [RegExp, CadetColumn][] = [
  // "שם פרטי צוער", "שם משפחה של הצוער": the cadet's, said in the title
  [/^שם פרטי( (של )?ה?(צוער|חניך))?$/, 'first'],
  [/^שם משפחה( (של )?ה?(צוער|חניך))?$/, 'last'],
  [/^(שם מלא|שם|שם הצוער|שם צוער|name)$/i, 'full'],
  [/^(מספר אישי|מ\.?\s?א\.?|מ"א)$/, 'pn'],
  [/^(טלפון|נייד|פלאפון|מספר טלפון|מספר פלאפון|טלפון נייד)( (של )?ה?(צוער|חניך))?$/, 'phone'],
  [/^(צוות|team)$/i, 'team'],
  [/^(שם איש (ה)?קשר|איש (ה)?קשר|שם קרוב( משפחה)?|קרוב משפחה)$/, 'cName'],
  [/^(קרבה|קרבה משפחתית|סוג קרבה|קשר משפחתי)$/, 'cRelation'],
  [/^(טלפון|פלאפון|נייד) (איש (ה)?קשר|קרוב( משפחה)?)$/, 'cPhone'],
  [/^(כתובת|כתובת מגורים|כתובת למקרה אסון|כתובת לשעת חירום|כתובת למקרה חירום)$/, 'cAddress'],
];

const norm = (cell: string) => cell.replace(/["״]/g, '"').replace(/\s+/g, ' ').trim();

/** a head cell's column, by its title alone */
export const titleOf = (cell: string): CadetColumn | null => TITLES.find(([re]) => re.test(norm(cell)))?.[1] ?? null;

const CADET_GROUP = /צוער|חניך/;
const CONTACT_GROUP = /אסון|חירום|איש קשר|קרוב|הורים|משפחה/;

/** what each group of the row above holds, column by column - a group's title stands over the columns after it */
function groupsOf(row: string[] | undefined, width: number): ('cadet' | 'contact' | 'other' | null)[] | null {
  if (!row?.some((c) => CADET_GROUP.test(c) || CONTACT_GROUP.test(c))) return null;
  const out: ('cadet' | 'contact' | 'other' | null)[] = [];
  let at: 'cadet' | 'contact' | 'other' | null = null;
  for (let i = 0; i < width; i++) {
    const c = norm(row[i] ?? '');
    if (c) at = CONTACT_GROUP.test(c) ? 'contact' : CADET_GROUP.test(c) ? 'cadet' : 'other';
    out.push(at);
  }
  return out;
}

/** a cadet's column in the contact's group: what it is for the contact */
const AS_CONTACT: Partial<Record<CadetColumn, CadetColumn>> = { full: 'cName', first: 'cName', phone: 'cPhone' };

/**
 * The columns of a head row, given the row above it (its groups) where there is one. A column we do not read is
 * null; each column is read once - the first of two alike.
 */
export function resolveColumns(head: string[], above?: string[]): (CadetColumn | null)[] {
  let cols = head.map(titleOf);
  const groups = groupsOf(above, head.length);
  if (groups) {
    const hasCadet = groups.includes('cadet');
    cols = cols.map((c, i) => {
      if (!c) return null;
      const g = groups[i];
      if (g === 'contact') return AS_CONTACT[c] ?? (c.startsWith('c') ? c : null);
      // only the cadet's group, when the list has one ("פרטי הצוער"); columns before any group are the cadet's too
      if (hasCadet && g && g !== 'cadet') return null;
      return c;
    });
  } else {
    // the contact around its relation: the name just before it, the phone after it
    const r = cols.indexOf('cRelation');
    if (r >= 0) {
      if (!cols.includes('cName')) {
        for (let i = r - 1; i >= Math.max(0, r - 2); i--)
          if (cols[i] === 'full' || cols[i] === 'first') {
            cols[i] = 'cName';
            break;
          }
      }
      if (!cols.includes('cPhone')) {
        const p = cols.findIndex((c, i) => i > r && c === 'phone');
        if (p >= 0) cols[p] = 'cPhone';
      }
    }
  }
  // each read once: the first of two alike
  return cols.map((c, i) => (c && cols.indexOf(c) === i ? c : null));
}

/** a phone as digits to compare: "054-1234567", "0541234567" and "+972 54 123 4567" alike */
export function phoneKey(s: string): string {
  let d = s.replace(/\D/g, '');
  if (d.startsWith('972')) d = `0${d.slice(3)}`;
  // a spreadsheet's number lost its leading zero
  if (d.length === 9 && d.startsWith('5')) d = `0${d}`;
  return d.length >= 9 ? d : '';
}

/** a phone as a list keeps it: a mobile number a spreadsheet stored as a number ("501234567") gets its zero back */
export const tidyPhone = (s: string): string => {
  const t = s.trim().replace(/\.0+$/, '');
  return /^5\d{8}$/.test(t) ? `0${t}` : t;
};
