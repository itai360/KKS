// Routes for version 3 (cadets, experiences, debriefs, documents), push and backup.
// Mounted inside the authenticated API router.

import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import express, { Router, type Request } from 'express';
import { z } from 'zod';
import { requireCommander, type UserRow } from './auth';
import { absenceSummary, absencesBetween, addCadetAbsence, deleteCadetAbsence } from './cadetAbsences';
import { cadetPlaces } from './cadetPlaces';
import { cadetStatuses, cadetStatusQuery } from './cadetStatus';
import { isCommander } from './taskRepo';
import {
  addExemption,
  addRecord,
  cadetDetail,
  createCadet,
  createExperience,
  deleteCadet,
  deleteExemption,
  deleteExperience,
  deleteRecord,
  disciplinePreview,
  reportProcedure,
  procedureOverview, cadetPunishments, weekPunishments,
  talkCadet,
  updateTalk,
  deleteTeam,
  assertFeedbackGiver,
  feedbackAxes,
  giveFeedback,
  importCadets,
  markExperience,
  listCadets,
  listExemptions,
  listExperiences,
  listTeams,
  saveTeam,
  updateCadet,
  noteFromRecord,
  setNoteTalk,
  announceCadetStatus,
  updateExperience,
  canManageCadet,
  cadetRow,
} from './cadets';
import { badRequest, clock, config, notFound, tz } from './core';
import { setGradeSheetLink, writeGradesToSheet } from './gradeSheet';
import { lookAtRosterSheet } from './rosterSheet';
import { gradeLiveStatus, lookAtGradeSheet, readGradeSheetNow, setGradeSheetLive, takeFromGradeSheet } from './gradeLive';
import { createEntry, deleteEntry, listEntries, markEntrySent, updateEntry } from './entries';
import { currentSlot, db } from './db';
import {
  addItem,
  addWeekNote,
  debriefContributions,
  submitDebriefContribution,
  reviewDebriefContributions,
  debriefToFill,
  companyPresenter,
  createDebrief,
  debriefDetail,
  lessonBank,
  reviewLesson,
  deleteDebrief,
  deleteItem,
  itemToRecurring,
  itemToTask,
  itemToTemplate,
  listDebriefs,
  updateDebrief,
  updateItem,
  weekNoteTarget,
  addTopic,
  deleteTopic,
  updateTopic,
} from './debriefs';
import {
  addDynamics,
  addExamTest,
  addNote,
  addPoint,
  cancelCommittee,
  committeeDetail,
  decideCommittee,
  deleteDynamics,
  deleteNote,
  deletePoint,
  evaluationFile,
  evaluationHistory,
  listEvaluations,
  referToCommittee,
  refreshCommitteeVersion,
  removeExamTest,
  updateEvaluationFields,
  examSheet,
  saveExamSheet,
  updateNote,
  updatePoint,
  gradesBoard,
} from './evaluations';
import { importGrades, previewGrades, readGradeSheets, removeGradeItem } from './grades';
import { createFileDocument, createLinkDocument, deleteDocument, documentRow, listDocuments, updateDocument } from './documents';
import { getFile, sendStoredFile, uploadName } from './files';
import { cadetsFromSpreadsheet, downloadGoogleSheet, downloadGoogleSheetNamed } from './sheets';
import { deleteSocioRound, importSocio, previewSocio, readSocioSheets, socioOfCadet, socioRound, updateSocioRound } from './sociometric';
import { addWeeklyItem, addWeeklyItems, deleteWeeklyItem, holdWeekly, reopenWeekly, updateWeeklyItem, weeklyTarget, weeklyView } from './weekly';
import { createObservation, deleteObservation, listObservations, updateObservation } from './observations';
import { companyRoleTracking } from './takpatz';
import { isCompanyRole } from '../../shared/observation';
import { deleteGuide, disciplineLog, disciplineOverview, fetchDocument, getGuide, guideFromFile, guideFromLink, saveGuide, setEnforced } from './discipline';
import { importDocument } from './debriefTemplate';
import { bulkSchema, runBulk } from './bulk';
import { addAbsence, deleteAbsence, listAbsences, reasonSeenBy, staffLoad } from './absences';
import { deleteAnnouncement, listAnnouncements, markAnnouncement, postAnnouncement, remindAnnouncement } from './announcements';
import { listSnapshots, restoreSnapshot, snapshotBefore, takeSnapshot } from './snapshots';
import { asKind, deleteCadetFeedback, saveCadetFeedback } from './cadetFeedback';
import { addRemark, deleteRemark, editRemark, remarksOf, subjectSchema } from './remarks';
import { archiveList, copyPreviousCycleTasks, coursesOverview, previousCourseDebrief, previousCourseDebriefs, previousCycleDebrief, previousCycleTrackDebrief, previousCycleWeek, previousTrackDebriefs, previousWeekDebriefs, promoteParallelCourse, startNewCourse, viewCourse, viewingCourse } from './courses';
import {
  addAction,
  addPoint as addDiscussionPoint,
  createDiscussion,
  deleteAction,
  deleteDiscussion,
  deletePoint as deleteDiscussionPoint,
  discussionDetail,
  listDiscussions,
  openActionTask,
  openActionTasks,
  orderPoints,
  reopenDiscussion,
  summarizeDiscussion,
  updateAction,
  updateDiscussion,
  updatePoint as updateDiscussionPoint,
} from './discussions';
import { createWeaponForm, decideWeaponForm, deleteWeaponForm, updateWeaponForm, weaponForm } from './weaponForms';
import { COPY_AREAS, copyIntoSlot, copySource, deleteSlot, inSlot, openParallelCourse, parallelCourses, slotOf, switchSlot } from './parallel';
import { addNewcomer, applyStaffChanges, courseStaff } from './courseStaff';
import { markStaffCheck, retryAllSheet, retrySheet, splitStaffCheck, staffChecksBoard } from './staffChecks';
import { activityFiles, createActivityFile, deleteActivityFile, updateActivityFile, weekIdOf } from './activityFiles';
import { addReservist, deleteReservist, listReservists, updateReservist } from './reservists';
import { isPushEndpoint } from './netguard';
import { alignmentFeed, deleteMessage, exportText, importAlignment, markSeen, pinMessage, unseenCount } from './alignment';
import { sendPush, subscribe, subscriptionCount, unsubscribe, vapidPublicKey } from './push';
import { changed } from './journal';
import { courseDebrief } from './courseDebrief';
import { requireAbility } from './abilities';
import { MAX_PART_BYTES, MAX_TRANSCRIPT_CHARS, summarizeTalk, talkAiStatus, transcribePart } from './talkAi';
import { suggestTraits } from './traitAi';
import { analyzeSmart, applySmart, checkSmart, smartStatus } from './smartEntry';
import { SUGGEST_MAX_CHARS } from '../../shared/traitSuggest';
import { TALK_TYPES } from '../../shared/constants';
import { isDateKey, localDateKey } from '../../shared/dates';
import { addKeyEvents, approvePlan, approveThreeWeek, approveTrackPlan, planDocument, plansOverview, removeKeyEvent, savePlan, saveThreeWeek, saveTrackPlan, threeWeekCandidates, threeWeekPlan, trackPlanDocument, markTrackLesson, markWeekLesson, weekBrief } from './plans';

const id = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw badRequest('מזהה לא תקין');
  return n;
};
const me = (req: Request): UserRow => req.user!;
const num = (v: unknown): number | undefined => (v === undefined || v === '' ? undefined : Number(v) || undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length ? v : undefined);

/** the grades screen open: the sheet is looked at again after this long */
const LOOK_MS = 12_000;

export function v3Router(): Router {
  const r = Router();

  // ---------------- teams & cadets ----------------

  r.get('/teams', (_req, res) => res.json(listTeams()));
  r.post('/teams', requireAbility('teams'), (req, res) => {
    saveTeam(me(req), req.body);
    res.json(listTeams());
  });
  r.put('/teams/:id', requireAbility('teams'), (req, res) => {
    saveTeam(me(req), req.body, id(req.params.id));
    res.json(listTeams());
  });
  r.delete('/teams/:id', requireCommander, (req, res) => {
    deleteTeam(id(req.params.id));
    res.json(listTeams());
  });

  r.get('/cadets', (req, res) =>
    res.json(listCadets(me(req), { teamId: num(req.query.team), status: str(req.query.status) ?? 'active', q: str(req.query.q) })),
  );
  r.post('/cadets', (req, res) => res.json(cadetDetail(me(req), createCadet(me(req), req.body))));
  r.post('/cadets/import', requireAbility('imports'), (req, res) => res.json(importCadets(me(req), req.body)));
  // a spreadsheet becomes the text of the paste import, which the commander reviews before importing
  r.post('/cadets/import/file', requireAbility('imports'), express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('לא התקבל קובץ');
    res.json(cadetsFromSpreadsheet(req.body));
  });
  r.post('/cadets/import/link', requireAbility('imports'), async (req, res) => {
    const { url } = z.object({ url: z.string().trim().min(10, 'הדביקו קישור').max(2000) }).parse(req.body);
    res.json(cadetsFromSpreadsheet(await downloadGoogleSheet(url, config.maxUploadMb * 1024 * 1024)));
  });
  r.get('/cadets/:id', (req, res) => res.json(cadetDetail(me(req), id(req.params.id))));
  r.patch('/cadets/:id', (req, res) => {
    updateCadet(me(req), id(req.params.id), req.body);
    res.json(cadetDetail(me(req), id(req.params.id)));
  });
  // the cadet's status to every staff member's phone again (it goes by itself when the status changes)
  r.post('/cadets/:id/status-news', (req, res) => res.json({ sent: announceCadetStatus(me(req), id(req.params.id)) }));
  // the course commander, or the cadet's team commander
  r.delete('/cadets/:id', (req, res) => {
    deleteCadet(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  r.post('/cadets/:id/records', (req, res) => {
    addRecord(me(req), id(req.params.id), req.body);
    res.json(cadetDetail(me(req), id(req.params.id)));
  });
  r.get('/cadets/:id/discipline-preview', (req, res) =>
    res.json(disciplinePreview(id(req.params.id), str(req.query.offense)?.slice(0, 300) ?? '', str(req.query.ladder)?.slice(0, 300), isDateKey(req.query.date) ? req.query.date : undefined)),
  );
  // not keeping to procedures (the "+"): into the cadet's discipline record
  r.post('/procedures', (req, res) => res.json(reportProcedure(me(req), req.body)));
  // every report the user may see, for the overview by cadet
  r.get('/procedures', (req, res) => res.json(procedureOverview(me(req))));
  r.get('/punishments', (req, res) => {
    const q = z.object({ since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
    res.json(weekPunishments(me(req), q.since, q.until));
  });
  r.get('/punishments/cadets/:id', (req, res) => res.json(cadetPunishments(me(req), id(req.params.id))));
  // a cadet's absences (the "+"): how many so far, a new one, and taking one away (from the evaluation file)
  r.get('/cadets/:id/absences/summary', (req, res) => res.json(absenceSummary(id(req.params.id))));
  // (and the שבצ״ק table in Google follows at once - rosterSheet.ts)
  r.post('/cadet-absences', (req, res) => {
    const added = addCadetAbsence(me(req), req.body);
    lookAtRosterSheet(0);
    res.json(added);
  });
  // the absences on the days of a weekly: the cadets' status
  r.get('/cadet-absences', (req, res) => {
    const q = z.object({ from: z.string().refine(isDateKey), to: z.string().refine(isDateKey) }).parse(req.query);
    res.json(absencesBetween(me(req), q.from, q.to));
  });
  r.delete('/cadet-absences/:id', (req, res) => {
    const cadetId = deleteCadetAbsence(me(req), id(req.params.id));
    lookAtRosterSheet(0);
    res.json(evaluationFile(me(req), cadetId));
  });
  // who is behind a number about the cadets, by its categories
  r.get('/cadet-status', (req, res) => res.json(cadetStatuses(me(req), cadetStatusQuery.parse(req.query))));
  // where each cadet is today: the output from the cadets' card
  r.get('/cadet-places', (req, res) => res.json(cadetPlaces(me(req))));
  r.get('/exemptions', (req, res) => res.json(listExemptions(me(req))));
  r.post('/cadets/:id/exemptions', (req, res) => {
    addExemption(me(req), id(req.params.id), req.body);
    res.json(cadetDetail(me(req), id(req.params.id)));
  });
  r.delete('/exemptions/:id', (req, res) => res.json(cadetDetail(me(req), deleteExemption(me(req), id(req.params.id)))));
  r.patch('/records/:id', (req, res) => res.json(cadetDetail(me(req), updateTalk(me(req), id(req.params.id), req.body))));

  // ---------------- a personal talk from its recording (talkAi.ts) ----------------

  // what the site can do: write out a recording, sum up a transcript
  r.get('/talks/ai', (_req, res) => res.json(talkAiStatus()));
  // one short part of the recording (WAV from the browser), written out; nothing of it is kept
  r.post('/talks/ai/transcribe', express.raw({ type: () => true, limit: MAX_PART_BYTES }), async (req, res) => {
    talkCadet(me(req), num(req.query.cadet));
    res.json({ text: await transcribePart(req.body as Buffer, String(req.headers['content-type'] ?? '')) });
  });
  // the transcript summed up in the fields of the talk's form, for the commander to correct and save
  r.post('/talks/ai/summarize', async (req, res) => {
    const p = z
      .object({ cadetId: z.number().int().positive(), type: z.enum(TALK_TYPES), transcript: z.string().max(MAX_TRANSCRIPT_CHARS, 'התמליל ארוך מדי לסיכום אחד') })
      .parse(req.body);
    const c = talkCadet(me(req), p.cadetId);
    res.json({ answers: await summarizeTalk(p.type, p.transcript, c.first_name) });
  });
  // a discipline record becomes a discipline note - the course commander's
  r.put('/records/:id/note-talk', (req, res) => res.json(setNoteTalk(me(req), id(req.params.id), req.body)));
  r.post('/records/:id/note', (req, res) => res.json(cadetDetail(me(req), noteFromRecord(me(req), id(req.params.id)))));
  r.delete('/records/:id', (req, res) => {
    deleteRecord(me(req), id(req.params.id));
    res.json({ ok: true });
  });

  // ---------------- smart entry: free text read into the right places (smartEntry.ts) ----------------

  // whether Claude reads the text (otherwise the built-in reading)
  r.get('/smart/status', (_req, res) => res.json(smartStatus()));
  // the text read into items - nothing is filed yet
  r.post('/smart/analyze', async (req, res) => res.json(await analyzeSmart(me(req), req.body?.text)));
  // the ladder and the permissions again, for items the writer changed
  r.post('/smart/check', (req, res) => res.json({ items: checkSmart(me(req), req.body) }));
  // the items the writer confirmed, each filed through its screen's own rules
  r.post('/smart/apply', (req, res) => res.json({ results: applySmart(me(req), req.body) }));

  // ---------------- enforcement ladder (from the course's document) ----------------

  r.get('/discipline/guide', (_req, res) => res.json(getGuide()));
  r.get('/discipline/overview', (req, res) => res.json(disciplineOverview(me(req))));
  r.get('/discipline/log', (req, res) => {
    const day = (v: unknown) => (isDateKey(v) ? v : undefined);
    res.json(disciplineLog(me(req), day(req.query.from), day(req.query.to)));
  });
  r.post('/discipline/guide/link', requireAbility('imports'), async (req, res) => {
    const { url } = z.object({ url: z.string().trim().min(10, 'הדביקו קישור').max(2000) }).parse(req.body);
    res.json(saveGuide(me(req), await guideFromLink(url, config.maxUploadMb * 1024 * 1024), url));
  });
  // a Word file, or the document pasted (its HTML)
  r.post('/discipline/guide/file', requireAbility('imports'), express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('לא התקבל קובץ');
    const name = req.headers['x-filename'] ? uploadName(req.headers['x-filename']) : '';
    res.json(saveGuide(me(req), guideFromFile(req.body), name && name !== 'pasted.html' ? `קובץ: ${name}` : 'הדבקה מהמסמך'));
  });
  // a case the commander does not enforce (or enforces again)
  r.put('/discipline/guide/enforced', requireCommander, (req, res) => res.json(setEnforced(me(req), req.body)));
  r.delete('/discipline/guide', requireCommander, (req, res) => {
    deleteGuide(me(req));
    res.json({ ok: true });
  });

  // ---------------- many items at once ----------------

  r.post('/bulk', async (req, res) => {
    // deleting many items at once can be undone from a snapshot taken just before
    const parsed = bulkSchema.safeParse(req.body);
    if (parsed.success && parsed.data.action === 'delete' && new Set(parsed.data.ids).size >= 5) await snapshotBefore('before_delete');
    res.json(runBulk(me(req), req.body));
  });

  // ---------------- evaluation files ----------------
  // every change answers with the cadet's file as the user may see it

  r.get('/evaluations', (req, res) => res.json(listEvaluations(me(req))));
  // the grade sheet, after an exam or a fitness test: read it, see what it changes, import it
  r.post('/evaluations/grades/file', requireAbility('imports'), express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('לא התקבל קובץ');
    res.json(readGradeSheets(me(req), req.body));
  });
  r.post('/evaluations/grades/link', requireAbility('imports'), async (req, res) => {
    const { url } = z.object({ url: z.string().trim().min(10, 'הדביקו קישור').max(2000) }).parse(req.body);
    res.json(readGradeSheets(me(req), await downloadGoogleSheet(url, config.maxUploadMb * 1024 * 1024)));
  });
  r.post('/evaluations/grades/preview', requireAbility('imports'), (req, res) => res.json(previewGrades(me(req), req.body)));
  r.post('/evaluations/grades/import', requireAbility('imports'), (req, res) => res.json(importGrades(me(req), req.body)));
  r.delete('/evaluations/grade-items/:id', requireCommander, (req, res) => {
    removeGradeItem(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  // ---------------- the sociometric ----------------
  // each team's sheet into a round; the results for the commander, a team's for its commander
  r.get('/sociometric', (req, res) => res.json(socioRound(me(req), req.query.round ? id(String(req.query.round)) : undefined)));
  r.post('/sociometric/file', requireAbility('cadetFiles'), express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('לא התקבל קובץ');
    res.json(readSocioSheets(me(req), req.body));
  });
  r.post('/sociometric/link', requireAbility('cadetFiles'), async (req, res) => {
    const { url } = z.object({ url: z.string().trim().min(10, 'הדביקו קישור').max(2000) }).parse(req.body);
    const { buf, name } = await downloadGoogleSheetNamed(url, config.maxUploadMb * 1024 * 1024);
    res.json({ name, sheets: readSocioSheets(me(req), buf) });
  });
  r.post('/sociometric/preview', requireAbility('cadetFiles'), (req, res) => res.json(previewSocio(me(req), req.body)));
  r.post('/sociometric/import', requireAbility('cadetFiles'), (req, res) => res.json(importSocio(me(req), req.body)));
  r.patch('/sociometric/rounds/:id', requireAbility('cadetFiles'), (req, res) => {
    updateSocioRound(me(req), id(req.params.id), req.body);
    res.json({ ok: true });
  });
  r.delete('/sociometric/rounds/:id', requireCommander, (req, res) => {
    deleteSocioRound(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  r.get('/cadets/:id/sociometric', (req, res) => res.json(socioOfCadet(me(req), id(req.params.id))));

  // ---------------- visitors' entry to the base (אישור כניסה) ----------------
  r.get('/entries', (req, res) => res.json(listEntries(me(req))));
  r.post('/entries', (req, res) => res.json({ id: createEntry(me(req), req.body) }));
  r.patch('/entries/:id', (req, res) => {
    updateEntry(me(req), id(req.params.id), req.body);
    res.json({ ok: true });
  });
  r.post('/entries/:id/sent', requireCommander, (req, res) => {
    markEntrySent(me(req), id(req.params.id), z.object({ sent: z.boolean().optional().default(true) }).parse(req.body ?? {}).sent);
    res.json({ ok: true });
  });
  r.delete('/entries/:id', (req, res) => {
    deleteEntry(me(req), id(req.params.id));
    res.json({ ok: true });
  });

  // ---------------- the weekly (שבועי) ----------------
  // each course week's staff meeting: anyone adds to it during the week, the commander holds it
  r.get('/weekly/target', (req, res) => res.json(weeklyTarget(me(req))));
  r.get('/weekly/:weekId', (req, res) => res.json(weeklyView(me(req), id(req.params.weekId))));
  // its first part: the week's main blocks and goals, as the week's plan has them
  r.get('/weekly/:weekId/brief', async (req, res) => res.json(await weekBrief(id(req.params.weekId))));
  r.post('/weekly/items', (req, res) => res.json(addWeeklyItem(me(req), req.body)));
  r.post('/weekly/items/batch', (req, res) => res.json(addWeeklyItems(me(req), req.body)));
  r.patch('/weekly/items/:id', (req, res) => {
    updateWeeklyItem(me(req), id(req.params.id), req.body);
    res.json({ ok: true });
  });
  r.delete('/weekly/items/:id', (req, res) => {
    deleteWeeklyItem(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  r.post('/weekly/:weekId/hold', requireCommander, (req, res) => res.json(holdWeekly(me(req), id(req.params.weekId), req.body)));
  r.post('/weekly/:weekId/reopen', requireCommander, (req, res) => {
    reopenWeekly(me(req), id(req.params.weekId));
    res.json({ ok: true });
  });

  r.get('/evaluations/committees/:id', (req, res) => res.json(committeeDetail(me(req), id(req.params.id))));
  r.post('/evaluations/committees/:id/refresh', requireCommander, (req, res) => res.json(evaluationFile(me(req), refreshCommitteeVersion(me(req), id(req.params.id)))));
  r.post('/evaluations/committees/:id/decision', requireCommander, (req, res) => res.json(evaluationFile(me(req), decideCommittee(me(req), id(req.params.id), req.body))));
  r.delete('/evaluations/committees/:id', requireCommander, (req, res) => res.json(evaluationFile(me(req), cancelCommittee(me(req), id(req.params.id)))));
  // one test's grades for every cadet the user may open, typed in together
  // (and the grade sheet read live - gradeLive.ts: looked at again while this screen is open)
  r.get('/grades', (req, res) => {
    lookAtGradeSheet(LOOK_MS);
    res.json({ ...gradesBoard(me(req)), live: gradeLiveStatus(me(req)) });
  });
  r.get('/grades/live', (req, res) => {
    lookAtGradeSheet(LOOK_MS);
    res.json(gradeLiveStatus(me(req)));
  });
  r.put('/grades/live', requireCommander, async (req, res) => {
    if (currentSlot()) throw badRequest('גליון הציונים מחובר בקורס הנוכחי');
    const p = z.object({ url: z.string().max(500).optional(), on: z.boolean().optional() }).parse(req.body);
    if (p.url !== undefined) setGradeSheetLink(p.url);
    if (p.on !== undefined) setGradeSheetLive(p.on);
    await readGradeSheetNow();
    res.json(gradeLiveStatus(me(req)));
  });
  r.post('/grades/live/read', requireCommander, async (req, res) => {
    await readGradeSheetNow();
    res.json(gradeLiveStatus(me(req)));
  });
  // the grades that are not the same here and in the sheet: the sheet's
  r.post('/grades/live/take', requireCommander, (req, res) => {
    const taken = takeFromGradeSheet(me(req));
    res.json({ taken, live: gradeLiveStatus(me(req)) });
  });
  r.get('/evaluations/sheet/:test', (req, res) => res.json(examSheet(me(req), req.params.test)));
  r.post('/evaluations/sheet', async (req, res) => {
    const { cadets, toSheet } = saveExamSheet(me(req), req.body);
    res.json({ cadets, sheet: await writeGradesToSheet(toSheet) });
  });
  r.get('/evaluations/:cadetId', (req, res) => res.json(evaluationFile(me(req), id(req.params.cadetId))));
  r.get('/evaluations/:cadetId/history', (req, res) => res.json(evaluationHistory(me(req), id(req.params.cadetId))));
  r.patch('/evaluations/:cadetId', async (req, res) => {
    const cadetId = id(req.params.cadetId);
    const toSheet = updateEvaluationFields(me(req), cadetId, req.body);
    // the grades typed: into the course's grade sheet as well
    if (toSheet.length) await writeGradesToSheet(toSheet);
    // a grade editor (the קה"ד) wrote grades into a file not open to them: saved, without the file
    res.json(canManageCadet(me(req), cadetRow(cadetId)) ? evaluationFile(me(req), cadetId) : { saved: true });
  });
  // a test added (or taken away) from one file is in the files of the whole course
  r.post('/evaluations/:cadetId/tests', (req, res) => {
    addExamTest(me(req), id(req.params.cadetId), req.body);
    res.json(evaluationFile(me(req), id(req.params.cadetId)));
  });
  r.delete('/evaluations/:cadetId/tests/:test', (req, res) => {
    removeExamTest(me(req), id(req.params.cadetId), String(req.params.test));
    res.json(evaluationFile(me(req), id(req.params.cadetId)));
  });
  r.post('/evaluations/:cadetId/dynamics', (req, res) => {
    addDynamics(me(req), id(req.params.cadetId), req.body);
    res.json(evaluationFile(me(req), id(req.params.cadetId)));
  });
  r.delete('/evaluations/dynamics/:id', (req, res) => res.json(evaluationFile(me(req), deleteDynamics(me(req), id(req.params.id)))));
  r.post('/evaluations/:cadetId/notes', (req, res) => {
    addNote(me(req), id(req.params.cadetId), req.body);
    res.json(evaluationFile(me(req), id(req.params.cadetId)));
  });
  r.patch('/evaluations/notes/:id', (req, res) => res.json(evaluationFile(me(req), updateNote(me(req), id(req.params.id), req.body))));
  r.delete('/evaluations/notes/:id', (req, res) => res.json(evaluationFile(me(req), deleteNote(me(req), id(req.params.id)))));
  r.post('/evaluations/:cadetId/points', (req, res) => {
    addPoint(me(req), id(req.params.cadetId), req.body);
    res.json(evaluationFile(me(req), id(req.params.cadetId)));
  });
  r.patch('/evaluations/points/:id', (req, res) => res.json(evaluationFile(me(req), updatePoint(me(req), id(req.params.id), req.body))));
  r.delete('/evaluations/points/:id', (req, res) => res.json(evaluationFile(me(req), deletePoint(me(req), id(req.params.id)))));
  r.post('/evaluations/:cadetId/committees', requireCommander, (req, res) => {
    referToCommittee(me(req), id(req.params.cadetId), req.body);
    res.json(evaluationFile(me(req), id(req.params.cadetId)));
  });

  // ---------------- the company commander's page ----------------

  // the instruction observations of the staff (תצפית הדרכה)
  r.get('/observations', (req, res) => res.json(listObservations(me(req))));
  r.post('/observations', (req, res) => res.json(createObservation(me(req), req.body)));
  r.put('/observations/:id', (req, res) => res.json(updateObservation(me(req), id(req.params.id), req.body)));
  r.delete('/observations/:id', (req, res) => {
    deleteObservation(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  // the company roles (ס' מ"פ, קב"ט): their experiences, and their rows in the teams' takpatz
  r.get('/company-roles', (req, res) => {
    const tracking = companyRoleTracking(me(req));
    // each experience with its stages (its track), the same marks as its row in the takpatz
    res.json({ experiences: listExperiences(me(req)).filter((x) => isCompanyRole(x.role)), tracking });
  });

  // ---------------- experiences ----------------

  r.get('/experiences', (req, res) =>
    res.json(
      listExperiences(me(req), {
        cadetId: num(req.query.cadet),
        mentorId: req.query.mine === '1' ? me(req).id : num(req.query.mentor),
        weekId: num(req.query.week),
      }),
    ),
  );
  // the axes already given to feedback points, offered when the next feedback is written
  r.get('/experiences/feedback-axes', (_req, res) => res.json(feedbackAxes()));
  r.post('/experiences', (req, res) => {
    const newId = createExperience(me(req), req.body);
    res.json(listExperiences(me(req)).find((x) => x.id === newId));
  });
  r.patch('/experiences/:id', (req, res) => {
    updateExperience(me(req), id(req.params.id), req.body);
    res.json(listExperiences(me(req)).find((x) => x.id === id(req.params.id)));
  });
  // the axis and the trait (אופן המימוש) a point's words speak of - Claude when set up, else the built-in matcher
  r.post('/experiences/:id/feedback/suggest', async (req, res) => {
    assertFeedbackGiver(me(req), id(req.params.id));
    const p = z.object({ text: z.string().max(SUGGEST_MAX_CHARS * 2, 'הפירוט ארוך מדי להמלצה'), kind: z.enum(['keep', 'improve']) }).parse(req.body ?? {});
    res.json(await suggestTraits(p.text, p.kind));
  });
  r.post('/experiences/:id/feedback', (req, res) => {
    giveFeedback(me(req), id(req.params.id), req.body);
    res.json(listExperiences(me(req)).find((x) => x.id === id(req.params.id)));
  });
  // the tracking table's mark
  r.post('/experiences/:id/mark', (req, res) => {
    markExperience(me(req), id(req.params.id), z.object({ marked: z.boolean() }).parse(req.body ?? {}).marked);
    res.json({ ok: true });
  });
  r.delete('/experiences/:id', (req, res) => {
    deleteExperience(me(req), id(req.params.id));
    res.json({ ok: true });
  });

  // ---------------- announcements to the staff ----------------

  r.get('/announcements', (req, res) => res.json(listAnnouncements(me(req), { pending: req.query.pending === '1' })));
  r.post('/announcements', (req, res) => {
    postAnnouncement(me(req), req.body);
    res.json(listAnnouncements(me(req)));
  });
  r.post('/announcements/:id/read', (req, res) => {
    markAnnouncement(me(req), id(req.params.id), req.body?.ack === true);
    res.json(listAnnouncements(me(req)));
  });
  r.post('/announcements/:id/remind', (req, res) => res.json({ reminded: remindAnnouncement(me(req), id(req.params.id)) }));
  r.delete('/announcements/:id', (req, res) => {
    deleteAnnouncement(me(req), id(req.params.id));
    res.json(listAnnouncements(me(req)));
  });

  // ---------------- availability ----------------

  r.get('/absences', (req, res) =>
    res.json(
      // who is away is for everyone; what they wrote about it is for them and the commander, and a sick
      // day reads as an absence to the rest (reasonSeenBy) - in the calendar and anywhere else
      listAbsences({ userId: num(req.query.user), from: isDateKey(req.query.from) ? req.query.from : undefined, to: isDateKey(req.query.to) ? req.query.to : undefined }).map((a) =>
        isCommander(me(req)) || a.userId === me(req).id ? a : { ...a, note: '', reason: reasonSeenBy(me(req), a.userId, a.reason) },
      ),
    ),
  );
  r.post('/absences', (req, res) => res.json(addAbsence(me(req), req.body)));
  r.delete('/absences/:id', (req, res) => {
    deleteAbsence(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  // who to give a task to: everyone's load, and who is away on its day
  r.get('/load', (req, res) =>
    res.json(staffLoad(isDateKey(req.query.date) ? req.query.date : undefined).map((l) => (l.away ? { ...l, away: { ...l.away, reason: reasonSeenBy(me(req), l.userId, l.away.reason) } } : l))),
  );

  // ---------------- debriefs ----------------

  // this cycle's debriefs; ?week= or ?event=: all of it; ?earlier=open: an earlier cycle's with work still open here
  r.get('/debriefs', (req, res) => {
    const of = { weekId: num(req.query.week), eventId: num(req.query.event) };
    res.json(listDebriefs(me(req), of.weekId || of.eventId ? of : { cycle: req.query.earlier === 'open' ? 'earlier-open' : 'this' }));
  });
  r.post('/debriefs', (req, res) => res.json(debriefDetail(me(req), createDebrief(me(req), req.body))));
  // who brings the company debrief on a day (the cadet in the broad experience of training officer)
  r.get('/debriefs/presenter', (req, res) => {
    const date = str(req.query.date);
    if (!date || !isDateKey(date)) throw badRequest('תאריך לא תקין');
    res.json(companyPresenter(date));
  });
  // on the way: a note for the week's weekly debrief (the bottom bar's "+")
  r.get('/debriefs/week-notes', (_req, res) => res.json(weekNoteTarget()));
  r.post('/debriefs/week-notes', (req, res) => res.json(addWeekNote(me(req), req.body)));
  r.get('/debriefs/:id/contributions', (req, res) => res.json(debriefContributions(me(req), id(req.params.id))));
  r.post('/debriefs/:id/contributions', (req, res) => {
    submitDebriefContribution(me(req), id(req.params.id), req.body);
    res.json(debriefContributions(me(req), id(req.params.id)));
  });
  r.post('/debriefs/:id/contributions/review', (req, res) => {
    reviewDebriefContributions(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), id(req.params.id)));
  });
  r.get('/debriefs/:id', (req, res) => res.json(debriefDetail(me(req), id(req.params.id))));
  r.patch('/debriefs/:id', (req, res) => {
    updateDebrief(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), id(req.params.id)));
  });
  // a debrief's template filled in (a Word file, the document pasted, or its link): each part into its place
  // (debriefTemplate.ts) - or a company debrief's own document, read for the screen to add to the form
  r.post('/debriefs/:id/import/file', express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('לא התקבל קובץ');
    res.json(importDocument(me(req), id(req.params.id), req.body));
  });
  r.post('/debriefs/:id/import/link', async (req, res) => {
    const { url } = z.object({ url: z.string().trim().min(10, 'הדביקו קישור').max(2000) }).parse(req.body);
    // who may fill it, before anything is fetched
    debriefToFill(me(req), id(req.params.id));
    res.json(importDocument(me(req), id(req.params.id), await fetchDocument(url, config.maxUploadMb * 1024 * 1024)));
  });
  r.delete('/debriefs/:id', (req, res) => {
    deleteDebrief(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  r.post('/debriefs/:id/items', (req, res) => {
    addItem(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), id(req.params.id)));
  });
  // points for discussion (as the weekly's topics): raised by the staff, discussed and decided in the debrief
  r.post('/debriefs/:id/topics', (req, res) => {
    addTopic(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), id(req.params.id)));
  });
  // the mid and end feedback to a cadet (cadetFeedback.ts): the team commander and the company commander
  r.put('/cadets/:id/feedbacks/:kind', (req, res) => res.json(saveCadetFeedback(me(req), id(req.params.id), asKind(req.params.kind), req.body)));
  r.delete('/cadets/:id/feedbacks/:kind', (req, res) => res.json(deleteCadetFeedback(me(req), id(req.params.id), asKind(req.params.kind))));
  // remarks on a week or a track (remarks.ts): anyone on the staff writes; each changes their own
  r.get('/remarks', (req, res) => res.json(remarksOf(me(req), subjectSchema.parse(req.query.subject), id(String(req.query.id ?? '')))));
  r.post('/remarks', (req, res) => res.json(addRemark(me(req), req.body)));
  r.patch('/remarks/:id', (req, res) => res.json(editRemark(me(req), id(req.params.id), req.body)));
  r.delete('/remarks/:id', (req, res) => res.json(deleteRemark(me(req), id(req.params.id))));
  r.patch('/debrief-topics/:id', (req, res) => res.json(debriefDetail(me(req), updateTopic(me(req), id(req.params.id), req.body))));
  r.delete('/debrief-topics/:id', (req, res) => res.json(debriefDetail(me(req), deleteTopic(me(req), id(req.params.id)))));

  const itemDebrief = (itemId: number) => {
    const row = db().get<{ debrief_id: number }>('SELECT debrief_id FROM debrief_items WHERE id = ?', itemId);
    if (!row) throw notFound('הפריט לא נמצא');
    return row.debrief_id;
  };
  r.patch('/debrief-items/:id', (req, res) => {
    const did = itemDebrief(id(req.params.id));
    updateItem(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), did));
  });
  // lessons kept for the next cycle: all, or those for a week or an event
  r.get('/lessons', (req, res) => res.json(lessonBank({ weekId: num(req.query.week), eventId: num(req.query.event) })));
  // on its week or event: a task, applied, or not relevant
  r.post('/lessons/:id/review', (req, res) => {
    reviewLesson(me(req), id(req.params.id), req.body);
    res.json(lessonBank({ weekId: req.body?.weekId, eventId: req.body?.eventId }));
  });
  r.delete('/debrief-items/:id', (req, res) => {
    const did = itemDebrief(id(req.params.id));
    deleteItem(me(req), id(req.params.id));
    res.json(debriefDetail(me(req), did));
  });
  r.post('/debrief-items/:id/task', (req, res) => {
    const did = itemDebrief(id(req.params.id));
    itemToTask(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), did));
  });
  r.post('/debrief-items/:id/recurring', (req, res) => {
    const did = itemDebrief(id(req.params.id));
    itemToRecurring(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), did));
  });
  r.post('/debrief-items/:id/template', (req, res) => {
    const did = itemDebrief(id(req.params.id));
    itemToTemplate(me(req), id(req.params.id), req.body);
    res.json(debriefDetail(me(req), did));
  });

  // ---------------- documents ----------------

  r.get('/documents', (req, res) => res.json(listDocuments(me(req), { category: str(req.query.category), weekId: num(req.query.week), q: str(req.query.q) })));
  r.post('/documents', (req, res) => {
    createLinkDocument(me(req), req.body);
    res.json(listDocuments(me(req)));
  });
  r.post('/documents/file', express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), async (req, res) => {
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf)) throw badRequest('הקובץ ריק');
    const name = uploadName(req.headers['x-filename']);
    const q = req.query;
    await createFileDocument(
      me(req),
      {
        title: str(q.title) ?? name,
        category: str(q.category) ?? 'אחר',
        description: str(q.description) ?? '',
        weekId: num(q.weekId) ?? null,
        restricted: q.restricted === '1',
        pinned: q.pinned === '1',
      },
      { buf, name, mime: String(req.headers['content-type'] ?? 'application/octet-stream').slice(0, 100) },
    );
    res.json(listDocuments(me(req)));
  });
  r.patch('/documents/:id', (req, res) => {
    updateDocument(me(req), id(req.params.id), req.body);
    res.json(listDocuments(me(req)));
  });
  r.delete('/documents/:id', (req, res) => {
    deleteDocument(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  r.get('/documents/:id/file', async (req, res) => {
    const d = documentRow(me(req), id(req.params.id));
    if (d.kind !== 'file' || !d.url) throw notFound();
    const data = await getFile(d.url);
    if (!data) throw notFound('הקובץ לא נמצא');
    sendStoredFile(res, data, d.mime, d.file_name);
  });

  // ---------------- push ----------------

  const subSchema = z.object({
    endpoint: z.string().url().max(2000).refine(isPushEndpoint, 'כתובת התראות לא מוכרת'),
    keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(4).max(100) }),
  });
  r.get('/push/key', (req, res) => res.json({ publicKey: vapidPublicKey(), subscriptions: subscriptionCount(me(req).id) }));
  // the commander's list of the staff shows who gets them on the phone: it follows at once
  r.post('/push/subscribe', (req, res) => {
    subscribe(me(req).id, subSchema.parse(req.body), String(req.headers['user-agent'] ?? ''));
    changed('users');
    res.json({ subscriptions: subscriptionCount(me(req).id) });
  });
  r.post('/push/unsubscribe', (req, res) => {
    const { endpoint } = z.object({ endpoint: z.string().max(2000) }).parse(req.body);
    unsubscribe(me(req).id, endpoint);
    changed('users');
    res.json({ subscriptions: subscriptionCount(me(req).id) });
  });
  r.post('/push/test', async (req, res) => {
    const sent = await sendPush(me(req).id, { id: 0, title: 'התראת בדיקה', body: 'ההתראות לטלפון פועלות', link: '/notifications', category: 'action' });
    res.json({ sent });
  });

  // ---------------- "יישור קו" (the staff's WhatsApp group) ----------------

  r.get('/alignment', (req, res) =>
    res.json(alignmentFeed({ q: typeof req.query.q === 'string' ? req.query.q : undefined, before: typeof req.query.before === 'string' ? req.query.before : undefined, beforeId: num(req.query.id) })),
  );
  r.get('/alignment/unseen', (req, res) => res.json({ n: unseenCount(me(req).id) }));
  r.post('/alignment/seen', (req, res) => {
    markSeen(me(req).id);
    res.json({ ok: true });
  });
  r.post('/alignment/import', (req, res) => {
    const { text } = z.object({ text: z.string().min(1, 'הדביקו את ההודעות').max(900_000) }).parse(req.body);
    res.json(importAlignment(me(req), text));
  });
  r.post('/alignment/import/file', express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('לא התקבל קובץ');
    res.json(importAlignment(me(req), exportText(req.body)));
  });
  r.post('/alignment/:id/pin', requireAbility('alignment'), (req, res) => {
    pinMessage(id(req.params.id), req.body);
    res.json({ ok: true });
  });
  r.delete('/alignment/:id', requireAbility('alignment'), (req, res) => {
    deleteMessage(id(req.params.id));
    res.json({ ok: true });
  });

  // ---------------- previous courses ----------------

  r.get('/courses', requireCommander, (req, res) => res.json(coursesOverview(viewingCourse(req))));
  // the same week in the previous course: what was done, and repeating it here
  r.get('/weeks/:id/previous-cycle', async (req, res) => res.json(await previousCycleWeek(id(req.params.id), me(req))));
  // the same week's debrief in the previous course: for every week (the weeks list), and one of them to read
  r.get('/weeks-previous-debriefs', async (_req, res) => res.json(await previousWeekDebriefs()));
  r.get('/weeks/:id/previous-cycle/debriefs/:debriefId', async (req, res) => res.json(await previousCycleDebrief(id(req.params.id), id(req.params.debriefId), me(req))));
  // every debrief of the previous course (the debriefs page), and one of them to read
  r.get('/previous-debriefs', async (req, res) => res.json(await previousCourseDebriefs(me(req))));
  // the course's debrief by subject (תחקור קורס): what came up on it, from the debriefs, the weekly and the lessons
  r.get('/course-debrief/:subject', (req, res) => res.json(courseDebrief(req.params.subject)));
  r.get('/previous-debriefs/:id', async (req, res) => res.json(await previousCourseDebrief(id(req.params.id), me(req))));
  // the same track's debriefs in the previous course: for every track (the tracks list), and one of them to read
  r.get('/tracks-previous-debriefs', async (_req, res) => res.json(await previousTrackDebriefs()));
  r.get('/tracks/:id/previous-cycle/debriefs/:debriefId', async (req, res) => res.json(await previousCycleTrackDebrief(id(req.params.id), id(req.params.debriefId), me(req))));
  r.post('/weeks/:id/previous-cycle/copy', async (req, res) => res.json(await copyPreviousCycleTasks(me(req), id(req.params.id), req.body)));
  r.post('/courses/new', requireCommander, async (req, res) => {
    const archive = await startNewCourse(me(req), req.body);
    viewCourse(res, null);
    res.json(archive);
  });
  // the previous courses: anyone on the staff opens one to read (nothing can be changed there) and comes back
  r.get('/courses/archives', (_req, res) => res.json(archiveList()));
  r.post('/courses/view', (req, res) => {
    const { id } = z.object({ id: z.number().int().positive().nullable() }).parse(req.body);
    viewCourse(res, id);
    res.json({ ok: true });
  });

  // ---------------- a cadet's exceptional-weapon form (weaponForms.ts) ----------------

  r.post('/cadets/:id/weapon-forms', (req, res) => res.json(weaponForm(me(req), createWeaponForm(me(req), id(req.params.id), req.body))));
  r.get('/weapon-forms/:id', (req, res) => res.json(weaponForm(me(req), id(req.params.id))));
  r.patch('/weapon-forms/:id', (req, res) => {
    updateWeaponForm(me(req), id(req.params.id), req.body);
    res.json(weaponForm(me(req), id(req.params.id)));
  });
  r.post('/weapon-forms/:id/decision', (req, res) => {
    decideWeaponForm(me(req), id(req.params.id), req.body);
    res.json(weaponForm(me(req), id(req.params.id)));
  });
  r.delete('/weapon-forms/:id', (req, res) => res.json({ ok: true, cadetId: deleteWeaponForm(me(req), id(req.params.id)) }));

  // ---------------- discussions (discussions.ts) ----------------

  r.get('/discussions', (req, res) => res.json(listDiscussions(me(req), { kind: typeof req.query.kind === 'string' ? req.query.kind : undefined })));
  r.post('/discussions', (req, res) => res.json(discussionDetail(me(req), createDiscussion(me(req), req.body))));
  r.get('/discussions/:id', (req, res) => res.json(discussionDetail(me(req), id(req.params.id))));
  r.patch('/discussions/:id', (req, res) => {
    updateDiscussion(me(req), id(req.params.id), req.body);
    res.json(discussionDetail(me(req), id(req.params.id)));
  });
  r.delete('/discussions/:id', (req, res) => {
    deleteDiscussion(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  r.post('/discussions/:id/points', (req, res) => {
    addDiscussionPoint(me(req), id(req.params.id), req.body);
    res.json(discussionDetail(me(req), id(req.params.id)));
  });
  r.post('/discussions/:id/points/order', (req, res) => {
    orderPoints(me(req), id(req.params.id), req.body);
    res.json(discussionDetail(me(req), id(req.params.id)));
  });
  r.patch('/discussion-points/:id', (req, res) => res.json(discussionDetail(me(req), updateDiscussionPoint(me(req), id(req.params.id), req.body))));
  r.delete('/discussion-points/:id', (req, res) => res.json(discussionDetail(me(req), deleteDiscussionPoint(me(req), id(req.params.id)))));
  r.post('/discussions/:id/actions', (req, res) => {
    addAction(me(req), id(req.params.id), req.body);
    res.json(discussionDetail(me(req), id(req.params.id)));
  });
  r.patch('/discussion-actions/:id', (req, res) => res.json(discussionDetail(me(req), updateAction(me(req), id(req.params.id), req.body))));
  r.delete('/discussion-actions/:id', (req, res) => res.json(discussionDetail(me(req), deleteAction(me(req), id(req.params.id)))));
  r.post('/discussion-actions/:id/task', (req, res) => res.json(discussionDetail(me(req), openActionTask(me(req), id(req.params.id)))));
  r.post('/discussions/:id/tasks', (req, res) => {
    const result = openActionTasks(me(req), id(req.params.id));
    res.json({ ...result, discussion: discussionDetail(me(req), id(req.params.id)) });
  });
  r.post('/discussions/:id/summarize', (req, res) => {
    const result = summarizeDiscussion(me(req), id(req.params.id), req.body);
    res.json({ ...result, discussion: discussionDetail(me(req), id(req.params.id)) });
  });
  r.post('/discussions/:id/reopen', (req, res) => {
    reopenDiscussion(me(req), id(req.params.id));
    res.json(discussionDetail(me(req), id(req.params.id)));
  });

  // ---------------- the staff's checklist for each cadet (staffChecks.ts) ----------------

  r.get('/staff-checks', (req, res) => res.json(staffChecksBoard(me(req))));
  r.post('/staff-checks/sheet/retry', requireCommander, async (req, res) => res.json(await retryAllSheet(me(req))));
  r.put('/staff-checks/:cadetId/:item', async (req, res) => res.json(await markStaffCheck(me(req), id(req.params.cadetId), String(req.params.item), req.body)));
  r.post('/staff-checks/:cadetId/:item/split', async (req, res) => res.json(await splitStaffCheck(me(req), id(req.params.cadetId), String(req.params.item), req.body)));
  r.post('/staff-checks/:cadetId/:item/sheet', async (req, res) => res.json({ mark: await retrySheet(me(req), id(req.params.cadetId), String(req.params.item)) }));

  // ---------------- a course opened beside the current one (parallel.ts) ----------------

  r.get('/courses/parallel', requireCommander, (req, res) => res.json({ courses: parallelCourses(), in: slotOf(req) }));
  r.post('/courses/parallel', requireCommander, (req, res) => {
    const course = openParallelCourse(me(req), req.body);
    changed('settings');
    res.json(course);
  });
  // moving between the courses: everyone works in the one they chose (null: the current course)
  r.post('/courses/switch', (req, res) => {
    const { id } = z.object({ id: z.number().int().positive().nullable() }).parse(req.body);
    switchSlot(res, id, me(req).id);
    res.json({ ok: true });
  });
  // a link from a notification: into the course it is about, then the screen
  r.get('/courses/open', (req, res) => {
    const c = String(req.query.c ?? '');
    const to = String(req.query.to ?? '/');
    const m = /^s(\d+)$/.exec(c);
    try {
      switchSlot(res, m ? Number(m[1]) : null, me(req).id);
    } catch {
      switchSlot(res, null); // a course since deleted, or become the current one
    }
    // only a screen of this app - never an address elsewhere (no "//", backslash, spaces or control characters)
    res.redirect(302, /^\/(?![/\\])[^\s\\]*$/.test(to) && !to.startsWith('/api/') ? to : '/');
  });
  r.get('/courses/parallel/:id/copy/:area', requireCommander, (req, res) => {
    const area = z.enum(COPY_AREAS as [string, ...string[]]).parse(req.params.area) as (typeof COPY_AREAS)[number];
    res.json(copySource(id(req.params.id), area, me(req)));
  });
  r.post('/courses/parallel/:id/copy', requireCommander, (req, res) => res.json(copyIntoSlot(id(req.params.id), req.body, me(req))));
  r.post('/courses/parallel/:id/promote', requireCommander, async (req, res) => {
    const archive = await promoteParallelCourse(me(req), id(req.params.id), req.body);
    switchSlot(res, null);
    res.json(archive);
  });
  // the staff, from cycle to cycle (courseStaff.ts): in a course beside the current one, and in the current one
  r.get('/courses/parallel/:id/staff', requireCommander, (req, res) => res.json(inSlot(id(req.params.id), courseStaff)));
  r.post('/courses/parallel/:id/staff', requireCommander, (req, res) => {
    const moved = inSlot(id(req.params.id), () => applyStaffChanges(me(req), req.body));
    res.json({ moved, staff: inSlot(id(req.params.id), courseStaff) });
  });
  r.post('/courses/parallel/:id/staff/new', requireCommander, (req, res) => {
    inSlot(id(req.params.id), () => null); // the course is there
    const userId = addNewcomer(me(req), req.body, true);
    res.json({ id: userId, staff: inSlot(id(req.params.id), courseStaff) });
  });
  r.get('/courses/staff', requireCommander, (_req, res) => res.json(courseStaff()));
  r.post('/courses/staff', requireCommander, (req, res) => {
    const moved = applyStaffChanges(me(req), req.body);
    res.json({ moved, staff: courseStaff() });
  });
  r.post('/courses/staff/new', requireCommander, (req, res) => {
    const userId = addNewcomer(me(req), req.body, false);
    res.json({ id: userId, staff: courseStaff() });
  });
  r.delete('/courses/parallel/:id', requireCommander, (req, res) => {
    deleteSlot(id(req.params.id));
    changed('settings');
    if (slotOf(req) === id(req.params.id)) switchSlot(res, null);
    res.json({ ok: true });
  });

  // ---------------- plan approval: the commander's documents for the commander above ----------------

  // the reservists in the contacts (reservists.ts): everyone sees them and adds; the commander and whoever added removes
  r.get('/reservists', (req, res) => res.json(listReservists(me(req))));
  r.post('/reservists', (req, res) => res.json(addReservist(me(req), req.body)));
  r.patch('/reservists/:id', (req, res) => res.json(updateReservist(me(req), id(req.params.id), req.body)));
  r.delete('/reservists/:id', (req, res) => {
    deleteReservist(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  // the weeks' activity files (activityFiles.ts): everyone sees them; their people and the commander move them on
  // ?track=: a track's files, by their titles - the same files, in the track's page too
  r.get('/activity-files', (req, res) => res.json(activityFiles(me(req), weekIdOf(req.query.week), weekIdOf(req.query.track))));
  r.post('/activity-files', (req, res) => res.json(createActivityFile(me(req), req.body)));
  r.patch('/activity-files/:id', (req, res) => res.json(updateActivityFile(me(req), id(req.params.id), req.body)));
  r.delete('/activity-files/:id', (req, res) => {
    deleteActivityFile(me(req), id(req.params.id));
    res.json({ ok: true });
  });
  r.get('/plans', requireAbility('plans'), async (_req, res) => res.json(await plansOverview()));
  // a training track's plan approval, as a week's
  r.get('/plans/tracks/:trackId', requireAbility('plans'), async (req, res) => res.json(await trackPlanDocument(me(req), id(req.params.trackId))));
  r.patch('/plans/tracks/:trackId', requireAbility('plans'), async (req, res) => {
    saveTrackPlan(me(req), id(req.params.trackId), req.body);
    res.json(await trackPlanDocument(me(req), id(req.params.trackId)));
  });
  // what was done with a lesson the plan brings - kept for the track (or the week), the same in every plan it is in
  r.put('/plans/tracks/:trackId/lesson-mark', requireAbility('plans'), async (req, res) => {
    markTrackLesson(me(req), id(req.params.trackId), req.body);
    res.json(await trackPlanDocument(me(req), id(req.params.trackId)));
  });
  r.put('/plans/:weekId/lesson-mark', requireAbility('plans'), async (req, res) => {
    markWeekLesson(me(req), id(req.params.weekId), req.body);
    res.json(await planDocument(id(req.params.weekId)));
  });
  r.post('/plans/tracks/:trackId/approve', requireCommander, async (req, res) => {
    await approveTrackPlan(me(req), id(req.params.trackId), req.body);
    res.json(await trackPlanDocument(me(req), id(req.params.trackId)));
  });
  r.get('/plans/:weekId', requireAbility('plans'), async (req, res) => res.json(await planDocument(id(req.params.weekId))));
  r.patch('/plans/:weekId', requireAbility('plans'), async (req, res) => {
    savePlan(me(req), id(req.params.weekId), req.body);
    res.json(await planDocument(id(req.params.weekId)));
  });
  r.post('/plans/:weekId/approve', requireCommander, async (req, res) => {
    await approvePlan(me(req), id(req.params.weekId), req.body);
    res.json(await planDocument(id(req.params.weekId)));
  });
  // the three-week plan: the week now and the three after it (or from a given week)
  r.get('/three-week', requireAbility('plans'), async (_req, res) => res.json(await threeWeekPlan(null)));
  r.get('/three-week/:weekId', requireAbility('plans'), async (req, res) => res.json(await threeWeekPlan(id(req.params.weekId))));
  r.patch('/three-week/:weekId', requireAbility('plans'), async (req, res) => {
    saveThreeWeek(me(req), id(req.params.weekId), req.body);
    res.json(await threeWeekPlan(id(req.params.weekId)));
  });
  // the key schedule by hand: what else of the schedule can be added to it, added, and any of it taken out
  r.get('/three-week/:weekId/candidates', requireAbility('plans'), async (req, res) => res.json(await threeWeekCandidates(id(req.params.weekId))));
  r.post('/plan-key-events', requireAbility('plans'), (req, res) => {
    addKeyEvents(req.body);
    res.json({ ok: true });
  });
  r.post('/plan-key-events/remove', requireAbility('plans'), (req, res) => {
    removeKeyEvent(req.body);
    res.json({ ok: true });
  });
  r.post('/three-week/:weekId/approve', requireCommander, async (req, res) => {
    await approveThreeWeek(me(req), id(req.params.weekId), req.body);
    res.json(await threeWeekPlan(id(req.params.weekId)));
  });

  // ---------------- backup ----------------

  r.get('/admin/snapshots', requireCommander, async (_req, res) => res.json(await listSnapshots()));
  r.post('/admin/snapshots', requireCommander, async (_req, res) => {
    await takeSnapshot('manual');
    res.json({ ok: true });
  });
  r.post('/admin/snapshots/:id/restore', requireCommander, async (req, res) => {
    await restoreSnapshot(String(req.params.id));
    res.json({ ok: true });
  });

  r.get('/admin/backup', requireCommander, (_req, res) => {
    const file = join(config.dataDir, `backup-${Date.now()}.db`);
    db().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const name = `kks-backup-${localDateKey(clock.now(), tz())}.db`;
    res.download(file, name, () => {
      try {
        unlinkSync(file);
      } catch {
        /* ignore */
      }
    });
  });

  return r;
}
