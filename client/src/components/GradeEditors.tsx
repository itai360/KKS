// Who types in exam and fitness grades for every cadet (settings.gradeEditors - e.g. the קה"ד): the commander
// chooses, on the evaluations page and in the settings' permissions. They write those grades only, through
// "הזנת ציונים לכולם" (server/src/evaluations.ts: isGradeEditor) - the rest of the file stays closed to them.

import { StaffChoiceLine } from './StaffChoice';

/** who types in exam and fitness grades for every cadet (e.g. the קה"ד) - the commander chooses */
export function GradeEditorsLine({ className }: { className?: string }) {
  return (
    <StaffChoiceLine
      setting="gradeEditors"
      icon="edit"
      chosen="מזינים ציוני מבחנים וכושר גופני לכל הצוערים"
      none='אפשר לתת לאיש סגל (למשל הקה"ד) להזין ציוני מבחנים וכושר גופני לכל הצוערים - בלי לפתוח את שאר התיק.'
      title="מי מזין ציוני מבחנים וכושר גופני"
      explain='מי שנבחר מזין ועורך את ציוני המבחנים והכושר הגופני של כל הצוערים בתיקי ההערכה, דרך "הזנת ציונים לכולם". שאר התיק נשאר פתוח רק למ"פ ולמפק"צ האחראי.'
      among={(u) => u.role !== 'commander'}
      className={className}
    />
  );
}
