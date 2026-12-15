// Every cadet's contact for an emergency (כתובת למקרה אסון), by team: who, their relation, the phone to call and
// the address - for the staff to have at hand. Each written in the cadet's details (components/EmergencyContact.tsx),
// or brought from the course's sheet by the cadets' list import - the cadet's group and the contact's group, or a
// table of contacts pasted with the cadets' phones (shared/cadetColumns.ts).

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { matchesSearch } from '@shared/search';
import { byTeamAndName } from '@shared/sort';
import type { Cadet, Team } from '@shared/types';
import { EmergencyDialog, EmergencyLines, hasEmergency } from '../components/EmergencyContact';
import { Icon } from '../components/Icon';
import { SearchInput } from '../components/SearchInput';
import { Empty, ErrorBox, Loading, PageHead } from '../components/ui';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { ImportCadets } from './CadetsPage';

export function EmergencyPage() {
  const { can, readOnly } = useSession();
  const { data, error, loading } = useApi<Cadet[]>('/api/cadets', ['cadets']);
  const teams = useApi<Team[]>('/api/teams', ['cadets']).data ?? [];
  const [q, setQ] = useState('');
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState<Cadet | null>(null);
  const [importing, setImporting] = useState(false);
  const list = useMemo(
    () =>
      [...(data ?? [])]
        .sort((a, b) => byTeamAndName({ team: a.teamName, last: a.lastName, first: a.firstName }, { team: b.teamName, last: b.lastName, first: b.firstName }))
        .filter((c) => !missing || !hasEmergency(c.emergency))
        .filter((c) => matchesSearch(q, c.fullName, c.teamName, c.emergency?.name, c.emergency?.address, c.emergency?.phone)),
    [data, q, missing],
  );
  const without = (data ?? []).filter((c) => !hasEmergency(c.emergency)).length;
  const groups = useMemo(() => {
    const out = new Map<string, Cadet[]>();
    for (const c of list) out.set(c.teamName ?? 'ללא צוות', [...(out.get(c.teamName ?? 'ללא צוות') ?? []), c]);
    return [...out];
  }, [list]);

  return (
    <div className="page">
      <PageHead
        title="כתובת למקרה אסון"
        sub="איש הקשר של כל צוער: מי, הקרבה, הטלפון והכתובת. נרשם בפרטי הצוער, או מגיע מהגיליון בייבוא רשימת הצוערים."
        actions={
          can('imports') && !readOnly ? (
            <button className="btn" onClick={() => setImporting(true)}>
              <Icon name="upload" /> ייבוא מגיליון
            </button>
          ) : undefined
        }
      />
      <ErrorBox error={error} />
      <div className="row wrap gap-8 mb-12">
        <SearchInput value={q} onValue={setQ} placeholder="חיפוש לפי צוער, איש קשר או כתובת" aria-label="חיפוש בכתובות למקרה אסון" />
        {without > 0 && (
          <label className="row gap-6 small">
            <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />
            רק מי שחסר ({without})
          </label>
        )}
      </div>
      {loading && !data ? (
        <Loading rows={4} />
      ) : !list.length ? (
        <Empty icon="home" title={data?.length ? 'לא נמצאו צוערים' : 'אין צוערים'} />
      ) : (
        groups.map(([team, cadets]) => (
          <section key={team} className="mb-16">
            <h2 className="section-title">
              {team} <span className="count-pill">{cadets.length}</span>
            </h2>
            <div className="list">
              {cadets.map((c) => (
                <div key={c.id} className="emergency-row">
                  <Link to={`/cadets/${c.id}`} className="strong emergency-cadet">
                    {c.fullName}
                  </Link>
                  <div className="grow">{hasEmergency(c.emergency) ? <EmergencyLines e={c.emergency} /> : <span className="small muted">לא נרשם</span>}</div>
                  {c.canEdit && !readOnly && (
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing(c)} aria-label={`עריכת הכתובת למקרה אסון של ${c.fullName}`}>
                      <Icon name="edit" size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))
      )}
      {editing && <EmergencyDialog cadet={editing} onClose={() => setEditing(null)} />}
      {importing && <ImportCadets teams={teams} contacts onClose={() => setImporting(false)} />}
    </div>
  );
}
