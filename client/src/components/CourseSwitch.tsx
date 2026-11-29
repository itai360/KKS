// Moving between the courses open side by side - the current one, and one opened beside it for the next cycle
// (server/src/parallel.ts): in the person's menu, and a line under the top bar while working in the one beside.

import { enterCourse } from '../lib/courses';
import { useSession } from '../lib/session';
import { Icon } from './Icon';
import { useToast } from './Toasts';

type Parallel = NonNullable<ReturnType<typeof useSession>['parallel']>;

/** the courses one may move between: the current one (not for someone only in the next one yet), and those beside it */
export function courseChoices(parallel: Parallel | null): { id: number | null; name: string }[] {
  if (!parallel) return [];
  return [...(parallel.away ? [] : [{ id: null as number | null, name: parallel.main }]), ...parallel.slots];
}

/**
 * In the settings: the next cycle the commander opened beside the current one, to move into and back - for
 * someone on its staff. Nothing when there is only the current course.
 */
export function CourseSwitchCard() {
  const { parallel } = useSession();
  const toast = useToast();
  const courses = courseChoices(parallel);
  if (courses.length < 2) return null;
  const here = parallel?.slot?.id ?? null;
  return (
    <section className="card" aria-labelledby="course-switch-h">
      <div className="card-head">
        <Icon name="layers" />
        <h3 className="grow" id="course-switch-h">
          קורסים
        </h3>
      </div>
      <div className="card-body col gap-12">
        <p className="small muted">מפקד הקורס פתח את המחזור הבא לצד הקורס הנוכחי. עוברים אליו כדי לעבוד בו - ההכנות, השבועות והמשימות שלו - וחוזרים לקורס הנוכחי בכל רגע.</p>
        <div className="course-choices">
          {courses.map((c) => {
            const isHere = c.id === here;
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
        </div>
      </div>
    </section>
  );
}

/** the courses to move between, in a menu - none when there is only the current one */
export function CourseMenuItems({ itemClass, iconSize, close }: { itemClass: string; iconSize: number; close: () => void }) {
  const { parallel } = useSession();
  const toast = useToast();
  if (!parallel) return null;
  const here = parallel.slot?.id ?? null;
  // someone new to the staff of the next course is not in the current one yet
  const courses = courseChoices(parallel);
  if (courses.length < 2) return null;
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
          {c.id === here && <Icon name="check" size={16} />}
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
