// Moving between the cycles: the current course, one opened beside it for the next cycle (server/src/parallel.ts),
// and the previous cycles, to read (server/src/courses.ts) - in the settings, in the person's menu, and a line
// under the top bar while working in the one beside.

import { shortDate } from '@shared/dates';
import { enterCourse, switchCourse } from '../lib/courses';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { GAP } from '../lib/format';

/** the previous cycles, the latest first - to open for reading */
export function usePreviousCycles(): { id: number; name: string; archivedAt: string }[] {
  const { viewing } = useSession();
  return useApi<{ id: number; name: string; archivedAt: string }[]>('/api/courses/archives', ['settings']).data ?? (viewing ? [{ id: viewing.id, name: viewing.name, archivedAt: '' }] : []);
}

type Parallel = NonNullable<ReturnType<typeof useSession>['parallel']>;

/** the courses one may move between: the current one (not for someone only in the next one yet), and those beside it */
export function courseChoices(parallel: Parallel | null): { id: number | null; name: string }[] {
  if (!parallel) return [];
  return [...(parallel.away ? [] : [{ id: null as number | null, name: parallel.main }]), ...parallel.slots];
}

/**
 * In the settings: the cycles to move between - the next one the commander opened beside the current one, to work
 * in and come back; the previous ones, to read. Nothing when there is only the current course.
 */
export function CourseSwitchCard() {
  const { parallel, viewing } = useSession();
  const toast = useToast();
  const previous = usePreviousCycles();
  const courses = courseChoices(parallel);
  if (courses.length < 2 && !previous.length) return null;
  const here = parallel?.slot?.id ?? null;
  return (
    <section className="card" aria-labelledby="course-switch-h">
      <div className="card-head">
        <Icon name="layers" />
        <h3 className="grow" id="course-switch-h">
          מחזורים
        </h3>
      </div>
      <div className="card-body col gap-12">
        {courses.length > 1 && <p className="small muted">מפקד הקורס פתח את המחזור הבא לצד הקורס הנוכחי. עוברים אליו כדי לעבוד בו - ההכנות, השבועות והמשימות שלו - וחוזרים לקורס הנוכחי בכל רגע.</p>}
        <div className="course-choices">
          {courses.map((c) => {
            const isHere = c.id === here && !viewing;
            return (
              <div key={c.id ?? 'main'} className={`course-choice${isHere ? ' is-here' : ''}`}>
                <Icon name={c.id === null ? 'flag' : 'layers'} size={18} />
                <span className="grow col">
                  <span className="strong">{c.name}</span>
                  <span className="tiny muted">{c.id === null ? 'הקורס הנוכחי' : 'המחזור הבא - נפתח לצד הנוכחי'}</span>
                </span>
                {isHere ? (
                  <span className="badge t-green">
                    <Icon name="check" size={12} /> כאן עכשיו
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`btn btn-sm${c.id === null ? '' : ' btn-primary'}`}
                    onClick={() => enterCourse(c.id).catch((e: Error) => toast({ title: e.message, tone: 'red' }))}
                  >
                    {c.id === null ? 'חזרה לקורס הנוכחי' : 'מעבר למחזור הבא'}
                  </button>
                )}
              </div>
            );
          })}
          {/* the previous cycles: to read - the debriefs, the weeks, what was done - and back */}
          {previous.map((p) => {
            const isHere = viewing?.id === p.id;
            return (
              <div key={`a${p.id}`} className={`course-choice${isHere ? ' is-here' : ''}`}>
                <Icon name="history" size={18} />
                <span className="grow col">
                  <span className="strong">{p.name}</span>
                  <span className="tiny muted">מחזור קודם - לקריאה{p.archivedAt ? `${GAP}הסתיים ${shortDate(p.archivedAt.slice(0, 10))}` : ''}</span>
                </span>
                {isHere ? (
                  <button type="button" className="btn btn-sm" onClick={() => void switchCourse(null).catch((e: Error) => toast({ title: e.message, tone: 'red' }))}>
                    חזרה לקורס הנוכחי
                  </button>
                ) : (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void switchCourse(p.id).catch((e: Error) => toast({ title: e.message, tone: 'red' }))}>
                    <Icon name="eye" size={14} /> פתיחה לקריאה
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** the courses to move between, in a menu - none when there is only the current one */
export function CourseMenuItems({ itemClass, iconSize, close }: { itemClass: string; iconSize: number; close: () => void }) {
  const { parallel, viewing } = useSession();
  const toast = useToast();
  const previous = usePreviousCycles();
  const here = parallel?.slot?.id ?? null;
  // someone new to the staff of the next course is not in the current one yet
  const courses = courseChoices(parallel);
  if (courses.length < 2 && !previous.length) return null;
  return (
    <div role="group" aria-label="קורסים" className="course-menu">
      <div className="course-menu-label">קורסים</div>
      {courses.map((c) => (
        <button
          key={c.id ?? 'main'}
          type="button"
          role="menuitemradio"
          aria-checked={c.id === here}
          className={itemClass}
          onClick={() => {
            close();
            if (c.id !== here) enterCourse(c.id).catch((e: Error) => toast({ title: e.message, tone: 'red' }));
          }}
        >
          <Icon name={c.id === null ? 'flag' : 'layers'} size={iconSize} />
          <span className="grow">
            {c.name}
            <span className="tiny muted course-menu-sub">{c.id === null ? 'הקורס הנוכחי' : 'נפתח לצד הנוכחי'}</span>
          </span>
          {c.id === here && !viewing && <Icon name="check" size={16} />}
        </button>
      ))}
      {previous.map((p) => (
        <button
          key={`a${p.id}`}
          type="button"
          role="menuitemradio"
          aria-checked={viewing?.id === p.id}
          className={itemClass}
          onClick={() => {
            close();
            if (viewing?.id !== p.id) switchCourse(p.id).catch((e: Error) => toast({ title: e.message, tone: 'red' }));
          }}
        >
          <Icon name="history" size={iconSize} />
          <span className="grow">
            {p.name}
            <span className="tiny muted course-menu-sub">מחזור קודם - לקריאה</span>
          </span>
          {viewing?.id === p.id && <Icon name="check" size={16} />}
        </button>
      ))}
    </div>
  );
}

/** working in the course opened beside the current one: said under the top bar, with the way back */
export function CourseBesideBar() {
  const { parallel } = useSession();
  const toast = useToast();
  if (!parallel?.slot) return null;
  if (parallel.away)
    return (
      <div className="update-bar course-bar is-beside no-print" role="status">
        <Icon name="layers" size={16} />
        <span className="grow">
          את/ה בסגל של <b>{parallel.slot.name}</b> - הקורס הבא. כשיתחיל, הוא יהפוך לקורס הנוכחי.
        </span>
      </div>
    );
  return (
    <div className="update-bar course-bar is-beside no-print" role="status">
      <Icon name="layers" size={16} />
      <span className="grow">
        עובדים ב<b>{parallel.slot.name}</b>, לצד הקורס הנוכחי - מה שנעשה כאן נשאר בו.
      </span>
      <button className="btn btn-sm" title={`מעבר ל${parallel.main}`} onClick={() => enterCourse(null).catch((e: Error) => toast({ title: e.message, tone: 'red' }))}>
        לקורס הנוכחי
      </button>
    </div>
  );
}
