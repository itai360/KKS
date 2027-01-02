// "פלט" on the cadets' card: where each cadet is today, by team - to look at, to copy as a message, or as a sheet
// (shared/cadetPlaces.ts). With the team is the usual, so those cadets stand together in one line.

import { useState } from 'react';
import { Link } from 'react-router';
import { fmtDateIL, shortDate, weekdayName } from '@shared/dates';
import { PLACE_LABELS, PLACE_OF_ONE, PLACES, placeDetail, placesMessage, placesTotal, type CadetPlaces, type Place, type TeamPlaces } from '@shared/cadetPlaces';
import { copyText } from '../lib/clipboard';
import { saveSheet } from '../lib/sheet';
import { useApi } from '../lib/useApi';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Modal } from './ui';

const LIGHT: Record<Place, string> = { away: 'orange', role: 'blue', broad: 'blue', team: 'green' };

export function PlacesButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-sm" aria-haspopup="dialog" aria-label="פלט: איפה כל צוער נמצא" onClick={() => setOpen(true)}>
        פלט
      </button>
      {open && <PlacesDialog onClose={() => setOpen(false)} />}
    </>
  );
}

const saveList = ({ teams }: CadetPlaces) =>
  saveSheet(
    'איפה כל צוער',
    ['צוות', 'צוער', 'איפה', 'פירוט', 'עד תאריך'],
    teams.flatMap((t) => t.cadets.map((c) => [t.name, c.name, PLACE_OF_ONE[c.place], c.what, c.until ? fmtDateIL(c.until) : ''])),
  );

function PlacesDialog({ onClose }: { onClose: () => void }) {
  const { data, error } = useApi<CadetPlaces>('/api/cadet-places', ['cadets', 'users', 'weeks', 'takpatz']);
  const toast = useToast();
  const all = data?.teams.flatMap((t) => t.cadets) ?? [];
  const copy = async () => {
    if (await copyText(placesMessage(data!))) toast({ title: 'הפלט הועתק', body: 'אפשר להדביק אותו בהודעה', tone: 'green' });
    else toast({ title: 'הפלט לא הועתק', body: 'הדפדפן לא אפשר להעתיק. אפשר להוריד אותו כקובץ Excel', tone: 'gray' });
  };
  return (
    <Modal
      title="איפה כל צוער"
      onClose={onClose}
      className="cst-modal places-modal"
      readOnly
      footer={
        all.length > 0 && (
          <>
            <button type="button" className="btn btn-primary" onClick={() => void copy()}>
              <Icon name="copy" /> העתקה להודעה
            </button>
            <button type="button" className="btn" onClick={() => void saveList(data!)}>
              <Icon name="download" /> קובץ Excel
            </button>
          </>
        )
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
      ) : !all.length ? (
        <p className="small muted cst-none">אין צוערים פעילים בקורס.</p>
      ) : (
        <>
          <p className="places-total">
            <b>
              יום {weekdayName(data.day)} {shortDate(data.day)}, {all.length} צוערים
            </b>
            <span className="muted">{placesTotal(all)}</span>
          </p>
          {data.teams.map((t) => (
            <Team key={t.id ?? 0} team={t} day={data.day} />
          ))}
        </>
      )}
    </Modal>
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
