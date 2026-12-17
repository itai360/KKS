// A discipline note in the evaluation file: a square for the talk with the cadet about it, marked once it was held.

import { beforeEach, expect, it } from 'vitest';
import { setup, type Ctx } from './helpers';

let c: Ctx;
let cadet = 0;
beforeEach(async () => {
  c = await setup();
  const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  cadet = (await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'ברק', personalNumber: '', teamId: team })).body.cadet.id;
});

it("a discipline note's talk is marked in the evaluation file - by whoever keeps the cadet's file", async () => {
  expect((await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', body: 'איחור למסדר', formal: true })).status).toBe(200);
  await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', body: 'רישום בלי הערה' });
  const file = async () => (await c.s1.get(`/api/evaluations/${cadet}`)).body as { discipline: { id: number; formal: boolean; noteTalk?: { at: string; byName: string } | null }[] };
  const note = (await file()).discipline.find((r) => r.formal)!;
  const plain = (await file()).discipline.find((r) => !r.formal)!;
  expect(note.noteTalk).toBeNull();
  expect((await c.s3.put(`/api/records/${note.id}/note-talk`, { done: true })).status).toBe(403);
  expect((await c.s1.put(`/api/records/${plain.id}/note-talk`, { done: true })).status).toBe(404);
  const r = await c.s1.put(`/api/records/${note.id}/note-talk`, { done: true });
  expect(r.status).toBe(200);
  expect(r.body.noteTalk).toMatchObject({ byName: expect.any(String) });
  expect((await file()).discipline.find((x) => x.id === note.id)!.noteTalk).toBeTruthy();
  await c.s1.put(`/api/records/${note.id}/note-talk`, { done: false });
  expect((await file()).discipline.find((x) => x.id === note.id)!.noteTalk).toBeNull();
});
