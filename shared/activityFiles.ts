// An activity file (תיק פעילות): the file of a week's activity, built by the one who looks after the activity
// files (chosen in the course) with the week's lead, and on its way: built, waiting for the company commander's
// approval, approved by the company commander, sent on to headquarters, approved.

export const ACTIVITY_FILE_STATUSES = ['building', 'awaiting', 'company_approved', 'sent', 'approved'] as const;
export type ActivityFileStatus = (typeof ACTIVITY_FILE_STATUSES)[number];

export const ACTIVITY_FILE_STATUS_LABELS: Record<ActivityFileStatus, string> = {
  building: 'בבנייה',
  awaiting: 'ממתין לאישור מ"פ',
  company_approved: 'אושר ע"י המ"פ',
  sent: 'נשלח למטה',
  approved: 'אושר',
};

/** its tone - on its way yellow, approved (by the company commander, or above) green - as the app's yellows and greens */
export const ACTIVITY_FILE_STATUS_TONES: Record<ActivityFileStatus, string> = {
  building: 't-yellow',
  awaiting: 't-yellow',
  company_approved: 't-green',
  sent: 't-yellow',
  approved: 't-green',
};

/**
 * The company commander's alone (any staff member moves a file's status otherwise): the company commander's
 * approval - giving it, and taking a file that is past it back before it.
 */
export function commanderOnlyStatus(from: ActivityFileStatus, to: ActivityFileStatus): boolean {
  const at = (s: ActivityFileStatus) => ACTIVITY_FILE_STATUSES.indexOf(s);
  return to === 'company_approved' || (at(from) >= at('company_approved') && at(to) < at('company_approved'));
}
