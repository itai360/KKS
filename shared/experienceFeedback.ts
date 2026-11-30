// The feedback after an experience (משוב לאחר התנסות), one format for every experience - a role or a
// broad one: a general written reference, a point to keep and a point to improve - more of either may be
// added - each its axis (ציר), then how it shows (אופן המימוש: one of that axis' traits in the catalog,
// shared/evaluationTraits.ts) and a few words on it - and a score from 0 to 100, read on the legend below.

import { TRAIT_AXES, traitAxis, traitSubAxis, traitsUnder, type Trait } from './evaluationTraits';

/** how many points of each kind the format asks for: one - and more may be added, up to the most */
export const FEEDBACK_POINTS = 1;
export const FEEDBACK_POINTS_MAX = 6;

export interface FeedbackPoint {
  /** how it shows (אופן המימוש): the trait's name - in feedback given before the catalog, the point in a few words */
  title: string;
  /** the axis (ציר) it belongs to: "axis - sub-axis", or the axis alone */
  axis: string;
  /** what was seen, in a sentence or two (may stay empty) */
  text: string;
  /** the trait's id in the catalog (none in feedback given before it) */
  trait?: string;
}

export interface ExperienceFeedbackForm {
  /** the general written reference (התייחסות כללית מילולית) */
  general: string;
  /** the points to keep (נקודות לשימור) */
  keep: FeedbackPoint[];
  /** the points to improve (נקודות לשיפור) */
  improve: FeedbackPoint[];
  /** what the score says, in a sentence or two - under it in the format (may stay empty) */
  scoreReason?: string;
}

export type PointKind = 'keep' | 'improve';
export const POINT_LABELS: Record<PointKind, string> = { keep: 'נקודה לשימור', improve: 'נקודה לשיפור' };

export const SCORE_MAX = 100;

export interface ScoreBand {
  label: string;
  /** as the legend writes it */
  range: string;
  /** the band goes up to this score, itself included */
  max: number;
  tone: 'red' | 'orange' | 'yellow' | 'gray' | 'blue' | 'green' | 'purple';
}

/** the legend (מקרא הערכה להתנסות): a band holds the scores up to its top - 60 is "נכשל", 61 is "מתחת לנדרש" */
export const SCORE_BANDS: readonly ScoreBand[] = [
  { label: 'נכשל', range: '60 ומטה', max: 60, tone: 'red' },
  { label: 'מתחת לנדרש', range: '60-70', max: 70, tone: 'orange' },
  { label: 'עמד בנדרש', range: '70-75', max: 75, tone: 'yellow' },
  { label: 'טוב', range: '75-80', max: 80, tone: 'gray' },
  { label: 'טוב מאוד', range: '80-85', max: 85, tone: 'blue' },
  { label: 'מצוין', range: '85-95', max: 95, tone: 'green' },
  { label: 'יוצא דופן לחיוב', range: '95-100', max: 100, tone: 'purple' },
];

export function scoreBand(score: number): ScoreBand {
  return SCORE_BANDS.find((b) => score <= b.max) ?? SCORE_BANDS[SCORE_BANDS.length - 1];
}

export interface FeedbackAxis {
  name: string;
  /** what it takes in: its traits in the catalog, in a line */
  about?: string;
}

export interface FeedbackAxisGroup {
  name: string;
  about: string;
  axes: readonly FeedbackAxis[];
}

/**
 * The axes a point belongs to - the course's evaluation axes (shared/evaluationTraits.ts, their one
 * source): each main axis with its sub-axes; an axis without sub-axes (חוסן) is chosen as it is.
 */
export const FEEDBACK_AXIS_GROUPS: readonly FeedbackAxisGroup[] = TRAIT_AXES.map((a) => ({
  name: a.name,
  about: a.about,
  axes: a.subAxes.length ? a.subAxes.map((s) => ({ name: s.name, about: s.traits.map((t) => t.name).join(', ') })) : [{ name: a.name, about: a.traits.map((t) => t.name).join(', ') }],
}));

/** an axis as a point keeps it: the main axis and its sub-axis - "מנהיגות - יעורר מוטיבציה" - or the main axis alone */
export const axisValue = (group: string, axis: string) => (group === axis ? group : `${group} - ${axis}`);

/** every axis that can be chosen, in the order of the groups */
export const FEEDBACK_AXES: readonly string[] = FEEDBACK_AXIS_GROUPS.flatMap((g) => g.axes.map((a) => axisValue(g.name, a.name)));

/** what an axis chosen takes in ("" for one typed before the list, or a value) */
export function axisAbout(value: string): string {
  for (const g of FEEDBACK_AXIS_GROUPS) for (const a of g.axes) if (axisValue(g.name, a.name) === value) return a.about ?? '';
  return '';
}

/** an axis value's place in the catalog: its axis and sub-axis ids (null: not one of the catalog's) */
export function axisPlace(value: string): { axis: string; sub: string | null } | null {
  for (const a of TRAIT_AXES) {
    if (!a.subAxes.length && value === a.name) return { axis: a.id, sub: null };
    for (const s of a.subAxes) if (value === axisValue(a.name, s.name)) return { axis: a.id, sub: s.id };
  }
  return null;
}

/** an axis and sub-axis of the catalog as a point keeps them */
export function axisValueOf(axisId: string, subId: string | null): string {
  const a = traitAxis(axisId);
  if (!a) return '';
  const s = traitSubAxis(a, subId);
  return s ? axisValue(a.name, s.name) : a.name;
}

/** the ways an axis shows (אופן המימוש): the traits under it in the catalog */
export function axisTraits(value: string): readonly Trait[] {
  const place = axisPlace(value);
  return place ? traitsUnder(place.axis, place.sub) : [];
}

/** what is wrong with a point's axis and how it shows (null: nothing) - only the catalog's own combinations */
export function pointProblem(p: Pick<FeedbackPoint, 'axis' | 'title' | 'trait'>): string | null {
  if (!p.axis.trim() || !p.title.trim()) return null;
  if (!axisPlace(p.axis)) return `הציר "${p.axis}" לא נמצא במאגר צירי ההערכה`;
  const traits = axisTraits(p.axis);
  const t = traits.find((x) => (p.trait ? x.id === p.trait : x.name === p.title.trim()));
  if (!t) return `"${p.title.trim()}" אינו אופן מימוש של הציר ${p.axis}`;
  return null;
}

export const emptyPoint = (): FeedbackPoint => ({ title: '', axis: '', text: '' });
export const emptyFeedback = (): ExperienceFeedbackForm => ({
  general: '',
  keep: Array.from({ length: FEEDBACK_POINTS }, emptyPoint),
  improve: Array.from({ length: FEEDBACK_POINTS }, emptyPoint),
});

/** nothing written in it */
export const isBlankPoint = (p: FeedbackPoint) => !p.title.trim() && !p.axis.trim() && !p.text.trim();

/** a point's name: "נקודה לשימור", numbered once there are more of its kind - "נקודה לשימור 2" */
export const pointName = (kind: PointKind, i: number, of: number) => (of > 1 ? `${POINT_LABELS[kind]} ${i + 1}` : POINT_LABELS[kind]);

/** the points as kept: one added and left empty is dropped - the first of each kind always stays */
export function tidyFeedback(f: ExperienceFeedbackForm): ExperienceFeedbackForm {
  const kept = (list: FeedbackPoint[]) => list.filter((p, i) => i === 0 || !isBlankPoint(p));
  return { ...f, keep: kept(f.keep), improve: kept(f.improve) };
}

/** what the feedback still lacks, in words: the general reference, each point and its axis, the score */
export function feedbackMissing(raw: ExperienceFeedbackForm, score: number | null): string[] {
  const f = tidyFeedback(raw);
  const out: string[] = [];
  if (!f.general.trim()) out.push('התייחסות כללית');
  for (const kind of ['keep', 'improve'] as const) {
    if (!f[kind].length) out.push(POINT_LABELS[kind]);
    f[kind].forEach((p, i) => {
      const name = pointName(kind, i, f[kind].length);
      // the axis first, then how it shows
      if (!p.axis.trim()) out.push(`הציר של ${name}`);
      else if (!p.title.trim()) out.push(`אופן המימוש של ${name}`);
    });
  }
  if (score === null) out.push('ציון');
  return out;
}

/**
 * a point in one line, as the paper form writes it: its axis, then how it shows - "(ציר: המקצוע הצבאי - להוביל)
 * האצלת סמכויות"; a point given before the catalog as it was written then: "the point (ציר: the axis)"
 */
export const pointLine = (p: FeedbackPoint) =>
  p.trait && p.axis.trim() ? `(ציר: ${p.axis.trim()}) ${p.title.trim()}` : `${p.title.trim()}${p.axis.trim() ? ` (ציר: ${p.axis.trim()})` : ''}`;

/** the points of a kind as text: each in its line, with its words under it */
export const pointsText = (points: FeedbackPoint[]) =>
  points
    .filter((p) => p.title.trim())
    .map((p) => [pointLine(p), p.text.trim()].filter(Boolean).join('\n'))
    .join('\n');

/** the score as it reads: "85 - טוב מאוד" */
export const scoreText = (score: number) => `${score} - ${scoreBand(score).label}`;

/** the whole feedback as text, in the order of the format - in the cadet's file and wherever it is searched */
export function feedbackText(f: ExperienceFeedbackForm, score: number | null): string {
  const points = (kind: PointKind) =>
    f[kind]
      .filter((p) => p.title.trim())
      .map((p) => [`${POINT_LABELS[kind]}: ${pointLine(p)}`, p.text.trim()].filter(Boolean).join('\n'));
  return [f.general.trim() && `התייחסות כללית: ${f.general.trim()}`, ...points('keep'), ...points('improve'), score !== null && `ציון להתנסות: ${scoreText(score)}`, f.scoreReason?.trim()]
    .filter(Boolean)
    .join('\n\n');
}

/** anything as a form (null when it is not one): one point of each kind at least, every field a string */
export function asFeedbackForm(v: unknown): ExperienceFeedbackForm | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<Record<keyof ExperienceFeedbackForm, unknown>>;
  const str = (s: unknown) => (typeof s === 'string' ? s : '');
  const points = (list: unknown) => {
    const given = (Array.isArray(list) ? list : []).slice(0, FEEDBACK_POINTS_MAX) as (Partial<Record<keyof FeedbackPoint, unknown>> | null)[];
    const read = given.map((p) => ({ title: str(p?.title), axis: str(p?.axis), text: str(p?.text), ...(typeof p?.trait === 'string' && p.trait ? { trait: p.trait } : {}) }));
    return read.length >= FEEDBACK_POINTS ? read : [...read, ...Array.from({ length: FEEDBACK_POINTS - read.length }, emptyPoint)];
  };
  const reason = str(o.scoreReason).trim();
  return { general: str(o.general), keep: points(o.keep), improve: points(o.improve), ...(reason ? { scoreReason: reason } : {}) };
}

/** a form as stored (JSON) read back */
export function readFeedbackForm(raw: string | null | undefined): ExperienceFeedbackForm | null {
  if (!raw) return null;
  try {
    return asFeedbackForm(JSON.parse(raw));
  } catch {
    return null;
  }
}
