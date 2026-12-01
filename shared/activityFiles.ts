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
