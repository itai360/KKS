// Who runs the takpatz of the whole course beside the commander (settings.takpatzManagers - e.g. the training
// officer): every team's, the catalog of experiences and the thirds' options (server/src/takpatz.ts: runsTakpatz).
// The commander chooses, on the takpatz's page and in the settings' permissions.

import { StaffChoiceLine } from '../StaffChoice';

export function TakpatzManagersLine({ className }: { className?: string }) {
  return (
    <StaffChoiceLine
      setting="takpatzManagers"
      icon="board"
      chosen="מנהלים את התקפ״צים של כל הצוותים"
      none='אפשר לתת לאיש סגל (למשל הקה"ד) לנהל את התקפ״צים של כל הצוותים - לשבץ התנסויות, גם רוחב, ולערוך את המאגר.'
      title="מי מנהל את התקפ״צים"
      explain="מי שנבחר רואה ועורך את התקפ״צ של כל הצוותים כמוך: שיבוץ התנסויות (גם רוחב) ושיבוץ סופי, מעקב, יעדים ושלישים, מאגר ההתנסויות, ייצוא וקישור לגיליון. כל שינוי נרשם בשמו."
      among={(u) => u.role === 'staff'}
      className={className}
    />
  );
}
