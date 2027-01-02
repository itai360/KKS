// On the cadets' status, two lists of today (shared/cadetPlaces.ts). The staff look at them and add an absence from
// them; taking them out - as a message, or as a sheet - is the commander's. "שבצ״ק": the absences by kind and for how
// long, and who is present. "פלט" ("איפה כל צוער" to the staff): where each cadet is, by team - with the team is the
// usual, so those cadets stand together in one line.

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ABSENCE_KIND_LABELS } from '@shared/absences';
import {
  absenceDetail,
  PLACE_LABELS,
  PLACE_OF_ONE,
  PLACES,
  placeDetail,
  placesMessage,
  placesTotal,
  rosterMessage,
  rosterOf,
  type CadetPlaces,
  type Place,
  type Roster,
  type TeamPlaces,
} from '@shared/cadetPlaces';
import { fmtDateIL, shortDate, weekdayName } from '@shared/dates';
import { copyText } from '../lib/clipboard';
import { useSession } from '../lib/session';
import { saveSheet } from '../lib/sheet';
import { useApi } from '../lib/useApi';
import { addAbsence } from './AbsenceReport';
import { Icon } from './Icon';
import { RosterSheetBar, useRosterReturn } from './RosterSheet';
import { useToast } from './Toasts';
import { ErrorBox, Modal } from './ui';

const LIGHT: Record<Place, string> = { away: 'orange', role: 'blue', broad: 'blue', team: 'green' };

/** the two lists of the day, on the cadets' status: שבצ״ק - the absences, of which kind and for how long; פלט - where
 *  each cadet is, the experiences too */
export function PlacesButtons() {
  const { isCommander } = useSession();
  const [open, setOpen] = useState<'roster' | 'places' | null>(null);
  useRosterReturn(() => setOpen('roster'));
  return (
    <>
      <button type="button" className="btn btn-sm" aria-haspopup="dialog" aria-label="שבצ״ק: חיסורי הצוערים היום" onClick={() => setOpen('roster')}>
        שבצ״ק
      </button>
      <button type="button" className="btn btn-sm" aria-haspopup="dialog" aria-label={isCommander ? 'פלט: איפה כל צוער נמצא' : undefined} onClick={() => setOpen('places')}>
        {isCommander ? 'פלט' : 'איפה כל צוער'}
      </button>
      {open === 'places' && <PlacesDialog onClose={() => setOpen(null)} />}
      {open === 'roster' && <RosterDialog onClose={() => setOpen(null)} />}
    </>
  );
}

const savePlaces = ({ teams }: CadetPlaces) =>
  saveSheet(
    'איפה כל צוער',
    ['צוות', 'צוער', 'איפה', 'פירוט', 'עד תאריך'],
    teams.flatMap((t) => t.cadets.map((c) => [t.name, c.name, PLACE_OF_ONE[c.place], c.what, c.until ? fmtDateIL(c.until) : ''])),
  );

/** a row for each cadet - and for each absence, when there is more than one that day */
const saveRoster = ({ teams }: CadetPlaces) =>
  saveSheet(
    'שבצ״ק',
    ['צוות', 'צוער', 'סטטוס', 'פירוט', 'ימים', 'מתאריך', 'עד תאריך'],
    teams.flatMap((t) =>
      t.cadets.flatMap((c) =>
        c.absences.length
          ? c.absences.map((a) => [t.name, c.name, ABSENCE_KIND_LABELS[a.kind ?? 'other'], a.note, a.days, fmtDateIL(a.startDate), fmtDateIL(a.endDate)])
          : [[t.name, c.name, 'נוכח', '', '', '', '']],
      ),
    ),
  );

function PlacesDialog({ onClose }: { onClose: () => void }) {
  return (
    <DayDialog title="איפה כל צוער" message={placesMessage} save={savePlaces} total={(d) => placesTotal(d.teams.flatMap((t) => t.cadets))} onClose={onClose}>
      {(d) => d.teams.map((t) => <Team key={t.id ?? 0} team={t} day={d.day} />)}
    </DayDialog>
  );
}

function RosterDialog({ onClose }: { onClose: () => void }) {
  const { isCommander } = useSession();
  return (
    <DayDialog
      title="שבצ״ק"
      message={rosterMessage}
      save={saveRoster}
      total={(d) => {
        const r = rosterOf(d);
        return `${r.total - r.absent} נוכחים, ${r.absent} בחיסור`;
      }}
      onClose={onClose}
    >
      {(d) => (
        <>
          {isCommander && <RosterSheetBar onLeave={onClose} />}
          <RosterList roster={rosterOf(d)} />
        </>
      )}
    </DayDialog>
  );
}

/** the day at the top and its list; then the commander's two ways out - a message, or a sheet - or the staff's absence to add */
function DayDialog({
  title,
  message,
  save,
  total,
  onClose,
  children,
}: {
  title: string;
  message: (d: CadetPlaces) => string;
  save: (d: CadetPlaces) => unknown;
  total: (d: CadetPlaces) => string;
  onClose: () => void;
  children: (d: CadetPlaces) => ReactNode;
}) {
  const { data, error } = useApi<CadetPlaces>('/api/cadet-places', ['cadets', 'users', 'weeks', 'takpatz']);
  const { isCommander, readOnly } = useSession();
  const toast = useToast();
  const count = data?.teams.reduce((n, t) => n + t.cadets.length, 0) ?? 0;
  const copy = async () => {
    if (await copyText(message(data!))) toast({ title: 'הפלט הועתק', body: 'אפשר להדביק אותו בהודעה', tone: 'green' });
    else toast({ title: 'הפלט לא הועתק', body: 'הדפדפן לא אפשר להעתיק. אפשר להוריד אותו כקובץ Excel', tone: 'gray' });
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      className="cst-modal places-modal"
      readOnly
      footer={
        count > 0 &&
        (isCommander ? (
          <>
            <button type="button" className="btn btn-primary" onClick={() => void copy()}>
              <Icon name="copy" /> העתקה להודעה
            </button>
            <button type="button" className="btn" onClick={() => void save(data!)}>
              <Icon name="download" /> קובץ Excel
            </button>
          </>
        ) : (
          !readOnly && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                // its form in place of this window, not over it
                onClose();
                addAbsence();
              }}
            >
              <Icon name="plus" /> חיסור
            </button>
          )
        ))
      }
    >
      {!data && <ErrorBox error={error} />}
      {!data ? (
        !error && (
          <div className="panel-wait" role="status" aria-label="טוען">
            <div className="skeleton" />
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        )
      ) : !count ? (
        <p className="small muted cst-none">אין צוערים פעילים בקורס.</p>
      ) : (
        <>
          <p className="places-total">
            <b>
              יום {weekdayName(data.day)} {shortDate(data.day)}, {count} צוערים
            </b>
            <span className="muted">{total(data)}</span>
          </p>
          {children(data)}
        </>
      )}
    </Modal>
  );
}

/** the absent by kind - each with what is told of it and how long - and then the present, by team */
function RosterList({ roster: r }: { roster: Roster }) {
  return (
    <>
      {r.kinds.map((k) => (
        <section key={k.kind} className="cst-group">
          <h3 className="cst-head">
            <span className="grow">{k.label}</span>
            <span className="cst-count">{k.list.length}</span>
          </h3>
          <ul className="cst-rows">
            {k.list.map((x, i) => (
              <li key={`${x.cadet.cadetId}-${i}`}>
                <Link className="cst-row" to={`/cadets/${x.cadet.cadetId}`}>
                  <span className="dot t-orange" aria-hidden="true" />
                  <span className="grow">
                    <span className="cst-name">
                      {x.cadet.name}
                      <span className="places-commander">{x.teamName}</span>
                    </span>
                    <span className="cst-detail">{absenceDetail(x.absence)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {r.present.length > 0 && (
        <section className="cst-group">
          <h3 className="cst-head">
            <span className="grow">נוכחים</span>
            <span className="cst-count">{r.total - r.absent}</span>
          </h3>
          <ul className="cst-rows">
            {r.present.map((t) => (
              <li key={t.id ?? 0} className="places-here">
                <span className="dot t-green" aria-hidden="true" />
                <span className="grow">
                  <span className="cst-name">{t.name}</span>
                  <span className="cst-detail">{t.cadets.map((c) => c.name).join(', ')}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Team({ team: t, day }: { team: TeamPlaces; day: string }) {
  const here = t.cadets.filter((c) => c.place === 'team');
  return (
    <section className="cst-group">
      <h3 className="cst-head">
        <span className="grow">
          {t.name}
          {t.commanderName && <span className="places-commander">{t.commanderName}</span>}
        </span>
        <span className="cst-count">
          {here.length}/{t.cadets.length} {PLACE_LABELS.team}
        </span>
      </h3>
      <ul className="cst-rows">
        {PLACES.filter((p) => p !== 'team').flatMap((p) =>
          t.cadets
            .filter((c) => c.place === p)
            .map((c) => (
              <li key={c.cadetId}>
                <Link className="cst-row" to={`/cadets/${c.cadetId}`}>
                  <span className={`dot t-${LIGHT[p]}`} aria-hidden="true" />
                  <span className="grow">
                    <span className="cst-name">{c.name}</span>
                    <span className="cst-detail">
                      {PLACE_OF_ONE[p]}
                      {placeDetail(c, day) && ` - ${placeDetail(c, day)}`}
                    </span>
                  </span>
                </Link>
              </li>
            )),
        )}
        {here.length > 0 && (
          <li className="places-here">
            <span className={`dot t-${LIGHT.team}`} aria-hidden="true" />
            <span className="grow">
              <span className="cst-name">{PLACE_LABELS.team}</span>
              <span className="cst-detail">{here.map((c) => c.name).join(', ')}</span>
            </span>
          </li>
        )}
      </ul>
    </section>
  );
}
