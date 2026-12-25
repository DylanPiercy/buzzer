import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import {
  ref,
  set,
  update,
  get,
  remove,
  runTransaction,
  serverTimestamp,
  onDisconnect,
  goOffline,
  goOnline,
  onValue,
} from 'firebase/database';
import { defaults, initialState, transition, playerNameKey, teamNameKey, type Game } from '../src/game';
let env: RulesTestEnvironment;
const projectId = 'demo-buzzer';
const id = 'room-test';
const path = 'games/' + id;
const db = (uid: string) => env.authenticatedContext(uid).database();
const game = (): Game => ({
  owner: 'host',
  code: '123456',
  createdAt: Date.now(),
  expiresAt: Date.now() + 3600000,
  nameIndexVersion: 1,
  teamNameIndexVersion: 1,
  settings: { ...defaults },
  state: initialState(),
});
function join(uid: string, name: string, teamId?: string, roomPath = path) {
  name = name.trim();
  const nameKey = playerNameKey(name);
  return update(ref(db(uid), roomPath), {
    [`players/${uid}`]: { name, nameKey, joinedAt: Date.now(), ...(teamId ? { teamId } : {}) },
    [`playerNames/${nameKey}`]: uid,
  });
}
function rename(uid: string, oldName: string, newName: string) {
  const previous = playerNameKey(oldName),
    name = newName.trim(),
    nameKey = playerNameKey(name);
  const changes: Record<string, string | null> = {
    [`players/${uid}/name`]: name,
    [`players/${uid}/nameKey`]: nameKey,
  };
  if (previous !== nameKey) {
    changes[`playerNames/${previous}`] = null;
    changes[`playerNames/${nameKey}`] = uid;
  }
  return update(ref(db(uid), path), changes);
}
function saveTeam(teamId: string, name: string, oldName?: string, uid = 'host', roomPath = path) {
  name = name.trim();
  const nameKey = teamNameKey(name),
    oldKey = oldName === undefined ? undefined : teamNameKey(oldName);
  const changes: Record<string, { name: string; nameKey: string } | string | null> = {
    [`teams/${teamId}`]: { name, nameKey },
  };
  if (oldKey !== nameKey) {
    if (oldKey) changes[`teamNames/${oldKey}`] = null;
    changes[`teamNames/${nameKey}`] = teamId;
  }
  return update(ref(db(uid), roomPath), changes);
}
function deleteTeam(teamId: string, name: string) {
  return update(ref(db('host'), path), { [`teams/${teamId}`]: null, [`teamNames/${teamNameKey(name)}`]: null });
}
async function seed(eliminateOnIncorrect = true) {
  const g = game();
  g.settings.eliminateOnIncorrect = eliminateOnIncorrect;
  await assertSucceeds(set(ref(db('host'), path), g));
  await assertSucceeds(saveTeam('red', 'Red'));
  await assertSucceeds(saveTeam('blue', 'Blue'));
  await assertSucceeds(join('a', 'Alice', 'red'));
  await assertSucceeds(join('b', 'Bob', 'blue'));
  const current = (await get(ref(db('host'), path))).val() as Game;
  current.state = transition(current.state, 'start', current);
  await assertSucceeds(set(ref(db('host'), path + '/state'), current.state));
  return current;
}
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId,
    database: { host: '127.0.0.1', port: 9000, rules: readFileSync('database.rules.json', 'utf8') },
  });
});
beforeEach(async () => {
  await env.clearDatabase();
});
afterAll(async () => {
  await env?.cleanup();
});
describe('Realtime Database security', () => {
  it('can create a room and reserve code but cannot list codes or rooms', async () => {
    const g = game();
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(set(ref(db('host'), 'codes/123456'), { gameId: id, owner: 'host', expiresAt: g.expiresAt }));
    await assertSucceeds(get(ref(db('viewer'), 'codes/123456')));
    await assertFails(get(ref(db('viewer'), 'codes')));
    await assertFails(get(ref(db('viewer'), 'games')));
  });
  it('rejects unauthenticated reads and outsider game writes', async () => {
    await seed();
    await assertFails(get(ref(env.unauthenticatedContext().database(), path)));
    await assertSucceeds(get(ref(db('viewer'), path)));
    await assertFails(set(ref(db('viewer'), path + '/state/phase'), 'ended'));
    await assertFails(set(ref(db('a'), path + '/settings/correctPoints'), 100));
  });
  it('permits exactly one competing buzz and blocks overwrites', async () => {
    const g = await seed();
    const generation = g.state.generation;
    const attempt = (uid: string, competitorId: string) =>
      runTransaction(
        ref(db(uid), path + '/state/buzz'),
        (v) => (v == null ? { playerId: uid, competitorId, generation } : undefined),
        { applyLocally: false },
      );
    const results = await Promise.allSettled([attempt('a', 'red'), attempt('b', 'blue')]);
    expect(results.filter((r) => r.status === 'fulfilled' && r.value.committed)).toHaveLength(1);
    await assertFails(set(ref(db('b'), path + '/state/buzz'), { playerId: 'b', competitorId: 'blue', generation }));
  });
  it('rejects spoofed, stale, spectator and out-of-window buzzes', async () => {
    const g = await seed(),
      generation = g.state.generation;
    const r = path + '/state/buzz';
    await assertFails(set(ref(db('a'), r), { playerId: 'b', competitorId: 'blue', generation }));
    await assertFails(set(ref(db('a'), r), { playerId: 'a', competitorId: 'blue', generation }));
    await assertFails(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: generation - 1 }));
    await assertFails(set(ref(db('viewer'), r), { playerId: 'viewer', competitorId: 'red', generation }));
    await assertSucceeds(set(ref(db('host'), path + '/state'), { ...g.state, phase: 'paused' }));
    await assertFails(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation }));
  });
  it('blocks joining after start by default, but permits self-join in lobby', async () => {
    await seed();
    await assertFails(join('late', 'Late', 'red'));
    await assertFails(set(ref(db('a'), path + '/players/a/name'), 'New name'));
  });
  it('enforces team exclusion and host judgement', async () => {
    const g = await seed();
    await assertSucceeds(
      set(ref(db('a'), path + '/state/buzz'), { playerId: 'a', competitorId: 'red', generation: g.state.generation }),
    );
    const current = (await get(ref(db('host'), path))).val() as Game;
    const next = transition(current.state, 'incorrect', current);
    await assertSucceeds(set(ref(db('host'), path + '/state'), next));
    await assertFails(
      set(ref(db('a'), path + '/state/buzz'), { playerId: 'a', competitorId: 'red', generation: next.generation }),
    );
  });
  it('allows only the host to change the boolean elimination setting', async () => {
    const g = game();
    await assertSucceeds(set(ref(db('host'), path), g));
    const setting = path + '/settings/eliminateOnIncorrect';
    await assertSucceeds(set(ref(db('host'), setting), false));
    await assertFails(set(ref(db('viewer'), setting), true));
    await assertFails(set(ref(db('host'), setting), 'false'));
    expect((await get(ref(db('host'), setting))).val()).toBe(false);
  });
  it.each(['displayAnimations', 'gameSoundEffects', 'countdownSoundEffects'] as const)(
    'allows only the host to change %s',
    async (key) => {
      await assertSucceeds(set(ref(db('host'), path), game()));
      const setting = path + '/settings/' + key;
      await assertSucceeds(set(ref(db('host'), setting), false));
      await assertFails(set(ref(db('viewer'), setting), true));
      await assertFails(set(ref(db('host'), setting), 'false'));
      expect((await get(ref(db('host'), setting))).val()).toBe(false);
      await env.clearDatabase();
      await seed();
      await assertSucceeds(set(ref(db('host'), setting), false));
    },
  );
  it('allows legacy rooms without effect settings', async () => {
    const g = game();
    delete g.settings.displayAnimations;
    delete g.settings.gameSoundEffects;
    delete g.settings.countdownSoundEffects;
    await assertSucceeds(set(ref(db('host'), path), g));
  });
  it('permits a fresh buzz from the same team when elimination is disabled', async () => {
    const g = await seed(false);
    const r = path + '/state/buzz';
    await assertSucceeds(set(ref(db('host'), path + '/settings/eliminateOnIncorrect'), true));
    await assertSucceeds(set(ref(db('host'), path + '/settings/eliminateOnIncorrect'), false));
    await assertSucceeds(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: g.state.generation }));
    const current = (await get(ref(db('host'), path))).val() as Game;
    const next = transition(current.state, 'incorrect', current);
    await assertSucceeds(set(ref(db('host'), path + '/state'), next));
    await assertFails(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: g.state.generation }));
    await assertFails(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: next.generation }));
    const reopened = transition(next, 'reopen', current);
    await assertSucceeds(set(ref(db('host'), path + '/state'), reopened));
    await assertSucceeds(
      set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: reopened.generation }),
    );
  });
  it('retains a disconnected player and permits reconnecting with the same identity during a game', async () => {
    const g = await seed();
    const playerRef = ref(db('a'), path + '/players/a');
    const original = (await get(playerRef)).val();
    await assertSucceeds(set(ref(db('a'), path + '/presence/a/first'), true));
    await assertSucceeds(
      set(ref(db('a'), path + '/state/buzz'), { playerId: 'a', competitorId: 'red', generation: g.state.generation }),
    );
    const current = (await get(ref(db('host'), path))).val() as Game;
    const next = transition(current.state, 'correct', current);
    await assertSucceeds(set(ref(db('host'), path + '/state'), next));
    await assertSucceeds(remove(ref(db('a'), path + '/presence/a/first')));
    expect((await get(ref(db('host'), path + '/presence/a'))).exists()).toBe(false);
    expect((await get(playerRef)).val()).toEqual(original);
    expect((await get(ref(db('host'), path + '/state/attempts'))).val()).toEqual(next.attempts);
    await assertFails(set(ref(db('viewer'), path + '/presence/a/other'), true));
    await assertSucceeds(set(ref(db('a'), path + '/presence/a/second'), true));
    await assertFails(
      set(ref(db('a'), path + '/state/buzz'), { playerId: 'a', competitorId: 'red', generation: next.generation }),
    );
    const advanced = transition(next, 'next', current);
    await assertSucceeds(set(ref(db('host'), path + '/state'), advanced));
    await assertSucceeds(
      set(ref(db('a'), path + '/state/buzz'), { playerId: 'a', competitorId: 'red', generation: advanced.generation }),
    );
  });
  it('rejects duplicate names across teams, even when a player disconnects', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(saveTeam('blue', 'Blue'));
    await assertSucceeds(join('a', 'Alice', 'red'));
    await assertFails(join('b', 'ALICE', 'blue'));
    await assertFails(join('b', ' Alice ', 'blue'));
    await assertSucceeds(join('b', 'Alice 2', 'blue'));
    await assertSucceeds(set(ref(db('a'), path + '/presence/a/first'), true));
    await assertSucceeds(remove(ref(db('a'), path + '/presence/a/first')));
    await assertFails(join('c', 'alice', 'blue'));
    expect((await get(ref(db('host'), path + '/players/a/name'))).val()).toBe('Alice');
  });
  it('accepts only one of two simultaneous name claims', async () => {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), path), g));
    const results = await Promise.allSettled([join('a', 'Sam'), join('b', 'sAM')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const snapshot = (await get(ref(db('host'), path))).val();
    expect(Object.keys(snapshot.players)).toHaveLength(1);
    expect(Object.keys(snapshot.playerNames)).toHaveLength(1);
  });
  it('validates name keys and rejects index-only or player-only writes', async () => {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), path), g));
    const fake = { name: 'Alice', nameKey: 'n:fake', joinedAt: Date.now() };
    await assertFails(update(ref(db('a'), path), { 'players/a': fake, 'playerNames/n:fake': 'a' }));
    await assertFails(set(ref(db('a'), path + '/players/a'), { ...fake, nameKey: 'n:alice' }));
    await assertFails(set(ref(db('a'), path + '/playerNames/n:alice'), 'a'));
    await assertFails(
      update(ref(db('a'), path), {
        'players/a': { ...fake, name: ' Alice ', nameKey: 'n: alice ' },
        'playerNames/n: alice ': 'a',
      }),
    );
    await assertSucceeds(join('a', 'Dr. A/B[#]$'));
    await assertFails(join('b', 'DR. A/B[#]$'));
    await assertSucceeds(join('b', 'Dr. A/B##'));
    await assertSucceeds(join('c', 'Élodie'));
    await assertFails(join('d', 'éLODIE'));
    await assertFails(
      update(ref(db('d'), path), {
        'players/d': { name: '\u00a0Élodie', nameKey: 'n:\u00a0élodie', joinedAt: Date.now() },
        'playerNames/n:\u00a0élodie': 'd',
      }),
    );
  });
  it('keeps names reserved when moving teams and releases them only on host removal', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(saveTeam('blue', 'Blue'));
    await assertSucceeds(join('a', 'Alice', 'red'));
    await assertSucceeds(set(ref(db('host'), path + '/players/a/teamId'), 'blue'));
    await assertFails(join('b', 'alice', 'red'));
    await assertFails(remove(ref(db('a'), path + '/playerNames/n:alice')));
    await assertFails(remove(ref(db('host'), path + '/playerNames/n:alice')));
    await assertFails(remove(ref(db('host'), path + '/players/a')));
    await assertSucceeds(update(ref(db('host'), path), { 'players/a': null, 'playerNames/n:alice': null }));
    await assertSucceeds(join('b', 'alice', 'red'));
  });
  it('allows reuse of a name in another room', async () => {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(set(ref(db('host'), 'games/other-room'), { ...g, code: '654321' }));
    await assertSucceeds(join('a', 'Alice'));
    await assertSucceeds(join('b', 'alice', undefined, 'games/other-room'));
  });
  it('allows existing players in legacy rooms but requires a new room for new joins', async () => {
    const legacy = game();
    delete legacy.nameIndexVersion;
    legacy.settings.mode = 'individual';
    legacy.players = { a: { name: 'Alice', joinedAt: Date.now() }, b: { name: 'Bob', joinedAt: Date.now() } };
    legacy.state = transition(legacy.state, 'start', legacy);
    await env.withSecurityRulesDisabled(async (context) => {
      await set(ref(context.database(), path), legacy);
    });
    await assertSucceeds(
      set(ref(db('a'), path + '/state/buzz'), {
        playerId: 'a',
        competitorId: 'a',
        generation: legacy.state.generation,
      }),
    );
    await assertFails(join('c', 'Charlie'));
  });
  it('allows renaming in the lobby without changing identity or team', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(join('a', 'Alice', 'red'));
    const before = (await get(ref(db('host'), path))).val() as Game;
    await assertSucceeds(rename('a', 'Alice', 'Alicia'));
    const after = (await get(ref(db('host'), path))).val() as Game;
    expect(after.players?.a).toMatchObject({ name: 'Alicia', teamId: 'red', joinedAt: before.players?.a.joinedAt });
    expect(after.state).toEqual(before.state);
    expect(after.playerNames?.['n:alice']).toBeUndefined();
    expect(after.playerNames?.['n:alicia']).toBe('a');
  });
  it('allows a player to switch to an existing team in the lobby without changing identity or name', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(saveTeam('blue', 'Blue'));
    await assertSucceeds(join('a', 'Alice', 'red'));
    await assertSucceeds(join('b', 'Bob', 'blue'));
    const before = (await get(ref(db('host'), path))).val() as Game;
    await assertSucceeds(set(ref(db('a'), path + '/players/a/teamId'), 'blue'));
    const after = (await get(ref(db('host'), path))).val() as Game;
    expect(after.players?.a).toEqual({ ...before.players?.a, teamId: 'blue' });
    expect(after.playerNames).toEqual(before.playerNames);
    expect(after.state).toEqual(before.state);
    await assertFails(set(ref(db('a'), path + '/players/a/teamId'), 'missing'));
    await assertFails(set(ref(db('a'), path + '/players/a/teamId'), 'red/name'));
    await assertFails(remove(ref(db('a'), path + '/players/a/teamId')));
    await assertFails(set(ref(db('a'), path + '/players/b/teamId'), 'red'));
    await assertFails(set(ref(db('viewer'), path + '/players/a/teamId'), 'red'));
    await assertFails(update(ref(db('a'), path + '/players/a'), { teamId: 'red', joinedAt: 0 }));
    await assertSucceeds(set(ref(db('host'), path + '/players/a/teamId'), 'red'));
  });
  it('rejects self-service team changes in individual mode', async () => {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(join('a', 'Alice'));
    await assertFails(set(ref(db('a'), path + '/players/a/teamId'), 'red'));
  });
  it('locks existing names and teams during every non-lobby phase, including mid-game joins', async () => {
    const g = game();
    g.settings.midGameJoin = true;
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(saveTeam('blue', 'Blue'));
    await assertSucceeds(join('a', 'Alice', 'red'));
    await assertSucceeds(join('b', 'Bob', 'blue'));
    const room = (await get(ref(db('host'), path))).val() as Game;
    const state = transition(room.state, 'start', room);
    await assertSucceeds(set(ref(db('host'), path + '/state'), state));
    await assertSucceeds(join('c', 'Charlie', 'red'));
    for (const phase of ['open', 'final', 'judged', 'paused', 'ended'] as const) {
      await assertSucceeds(set(ref(db('host'), path + '/state'), { ...state, phase }));
      await assertFails(rename('a', 'Alice', 'Alicia'));
      await assertFails(rename('a', 'Alice', 'ALICE'));
      await assertFails(set(ref(db('a'), path + '/players/a/teamId'), 'blue'));
      await assertFails(rename('c', 'Charlie', 'Charles'));
      await assertFails(set(ref(db('c'), path + '/players/c/teamId'), 'blue'));
      await assertFails(set(ref(db('host'), path + '/players/a/teamId'), 'blue'));
    }
    const after = (await get(ref(db('host'), path))).val() as Game;
    expect(after.players?.a).toMatchObject({ name: 'Alice', teamId: 'red' });
    expect(after.players?.c).toMatchObject({ name: 'Charlie', teamId: 'red' });
    expect(after.playerNames).toEqual({ 'n:alice': 'a', 'n:bob': 'b', 'n:charlie': 'c' });
  });
  it('rejects renaming to an existing name, permits case-only changes and frees the previous name', async () => {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(join('a', 'Alice'));
    await assertSucceeds(join('b', 'Bob'));
    await assertFails(rename('a', 'Alice', '  bOB  '));
    expect((await get(ref(db('host'), path + '/players/a/name'))).val()).toBe('Alice');
    await assertSucceeds(rename('a', 'Alice', 'ALICE'));
    expect((await get(ref(db('host'), path + '/playerNames/n:alice'))).val()).toBe('a');
    await assertSucceeds(rename('a', 'ALICE', 'Alicia'));
    await assertSucceeds(join('c', 'Alice'));
  });
  it('allows only one competing rename to the same name', async () => {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(join('a', 'Alice'));
    await assertSucceeds(join('b', 'Bob'));
    const [one, two] = await Promise.allSettled([rename('a', 'Alice', 'Sam'), rename('b', 'Bob', 'sAM')]);
    expect([one, two].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const snapshot = (await get(ref(db('host'), path))).val() as Game;
    expect(Object.keys(snapshot.players ?? {})).toHaveLength(2);
    expect(Object.keys(snapshot.playerNames ?? {})).toHaveLength(2);
  });
  it('blocks index bypass, changes to other players, roster changes through rename, and post-game renaming', async () => {
    const g = await seed();
    await assertFails(set(ref(db('a'), path + '/players/a/name'), 'Different'));
    await assertFails(set(ref(db('a'), path + '/players/b/name'), 'BOB'));
    await assertFails(set(ref(db('a'), path + '/players/a/joinedAt'), 0));
    await assertFails(set(ref(db('a'), path + '/players/a/teamId'), 'blue'));
    await assertFails(
      update(ref(db('a'), path), {
        'players/a/name': 'Alicia',
        'players/a/nameKey': 'n:alicia',
        'playerNames/n:alicia': 'a',
      }),
    );
    await assertFails(remove(ref(db('a'), path + '/playerNames/n:alice')));
    await assertSucceeds(set(ref(db('host'), path + '/state'), transition(g.state, 'end', g)));
    await assertFails(rename('a', 'Alice', 'Alicia'));
  });
  it('permits only host countdown settings within 3–15 seconds or off', async () => {
    const g = game();
    await assertSucceeds(set(ref(db('host'), path), g));
    const setting = path + '/settings/answerTimeSeconds';
    for (const seconds of [0, 3, 15, 5]) await assertSucceeds(set(ref(db('host'), setting), seconds));
    for (const seconds of [-1, 1, 2, 16, 3.5, '5', true]) await assertFails(set(ref(db('host'), setting), seconds));
    await assertFails(set(ref(db('viewer'), setting), 10));
  });
  it('requires an accepted server timestamp for timed buzzes and rejects forged timestamps', async () => {
    const g = game();
    g.settings.answerTimeSeconds = 5;
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(saveTeam('blue', 'Blue'));
    await assertSucceeds(join('a', 'Alice', 'red'));
    await assertSucceeds(join('b', 'Bob', 'blue'));
    const room = (await get(ref(db('host'), path))).val() as Game;
    const state = transition(room.state, 'start', room);
    await assertSucceeds(set(ref(db('host'), path + '/state'), state));
    await assertSucceeds(set(ref(db('host'), path + '/settings/answerTimeSeconds'), 10));
    const r = ref(db('a'), path + '/state/buzz');
    const buzz = { playerId: 'a', competitorId: 'red', generation: state.generation };
    await assertFails(set(r, buzz));
    await assertFails(set(r, { ...buzz, answerDurationMs: 10000, answerStartedAt: Date.now() + 60000 }));
    await assertFails(set(r, { ...buzz, answerDurationMs: 10000, answerStartedAt: Date.now() - 60000 }));
    await assertFails(set(r, { ...buzz, answerStartedAt: serverTimestamp() }));
    await assertFails(set(r, { ...buzz, answerDurationMs: 5000, answerStartedAt: serverTimestamp() }));
    const result = await assertSucceeds(
      runTransaction(
        r,
        (current) =>
          current === null ? { ...buzz, answerDurationMs: 10000, answerStartedAt: serverTimestamp() } : undefined,
        { applyLocally: false },
      ),
    );
    expect(result.committed).toBe(true);
    const accepted = (await get(r)).val();
    expect(accepted.answerDurationMs).toBe(10000);
    await assertSucceeds(set(ref(db('host'), path + '/settings/answerTimeSeconds'), 0));
    expect((await get(r)).val().answerDurationMs).toBe(10000);
    expect(accepted.answerStartedAt).toBeGreaterThan(Date.now() - 5000);
    expect(accepted.answerStartedAt).toBeLessThanOrEqual(Date.now() + 1000);
    await assertFails(set(ref(db('a'), path + '/state/buzz/answerStartedAt'), serverTimestamp()));
    const live = (await get(ref(db('host'), path))).val() as Game;
    await assertSucceeds(
      set(
        ref(db('host'), path + '/state'),
        transition(live.state, 'incorrect', live, accepted.answerStartedAt + 5000),
      ),
    );
    const after = (await get(ref(db('host'), path))).val() as Game;
    expect(after.state.excluded?.red).toBe(true);
  });
  it('enforces unique team names irrespective of case and surrounding whitespace', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    await assertSucceeds(saveTeam('red', '  Red  '));
    await assertFails(saveTeam('duplicate', 'rED'));
    await assertFails(saveTeam('duplicate', '  RED  '));
    await assertSucceeds(saveTeam('blue', 'Blue'));
    await assertSucceeds(saveTeam('punctuation', 'A/B.#'));
    await assertFails(saveTeam('duplicate', 'a/b.#'));
    expect((await get(ref(db('host'), path + '/teamNames'))).val()).toEqual({
      'n:red': 'red',
      'n:blue': 'blue',
      'n:a%2fb%2e%23': 'punctuation',
    });
    // Team and player name reservations are separate namespaces.
    await assertSucceeds(join('a', 'Red', 'red'));
  });
  it('allows case-only renames and frees the old team name after renaming or deleting', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertSucceeds(saveTeam('blue', 'Blue'));
    await assertSucceeds(join('a', 'Alice', 'red'));
    await assertFails(saveTeam('red', '  bLUE  ', 'Red'));
    await assertSucceeds(saveTeam('red', 'RED', 'Red'));
    await assertSucceeds(saveTeam('red', 'Crimson', 'RED'));
    const g = (await get(ref(db('host'), path))).val() as Game;
    expect(g.teams?.red).toEqual({ name: 'Crimson', nameKey: 'n:crimson' });
    expect(g.players?.a.teamId).toBe('red');
    expect(g.teamNames?.['n:red']).toBeUndefined();
    await assertSucceeds(saveTeam('newRed', 'Red'));
    await assertSucceeds(deleteTeam('newRed', 'Red'));
    await assertSucceeds(saveTeam('anotherRed', 'red'));
  });
  it('accepts only one of two concurrent team name claims', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    const results = await Promise.allSettled([saveTeam('first', 'Same'), saveTeam('second', 'sAME')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const g = (await get(ref(db('host'), path))).val() as Game;
    expect(Object.keys(g.teams ?? {})).toHaveLength(1);
    expect(Object.values(g.teamNames ?? {})).toEqual(Object.keys(g.teams ?? {}));
  });
  it('rejects index bypass, malformed names, index overwrites and incomplete team deletions', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    await assertSucceeds(saveTeam('red', 'Red'));
    await assertFails(set(ref(db('host'), path + '/teams/blue'), { name: 'Blue', nameKey: 'n:blue' }));
    await assertFails(set(ref(db('host'), path + '/teamNames/n:blue'), 'blue'));
    await assertFails(
      update(ref(db('host'), path), { 'teams/fake': { name: 'Red', nameKey: 'n:fake' }, 'teamNames/n:fake': 'fake' }),
    );
    await assertFails(
      update(ref(db('host'), path), {
        'teams/fake': { name: ' Red ', nameKey: 'n: red ' },
        'teamNames/n: red ': 'fake',
      }),
    );
    await assertFails(set(ref(db('host'), path + '/teamNames/n:red'), 'other'));
    await assertFails(remove(ref(db('host'), path + '/teamNames/n:red')));
    await assertFails(remove(ref(db('host'), path + '/teams/red')));
    await assertFails(
      update(ref(db('host'), path), {
        'teams/red': { name: 'Crimson', nameKey: 'n:crimson' },
        'teamNames/n:crimson': 'red',
      }),
    );
    await assertFails(saveTeam('other', 'Other', undefined, 'viewer'));
    await assertSucceeds(deleteTeam('red', 'Red'));
  });
  it('allows reuse of the same team name in another room and locks team changes during play', async () => {
    await seed();
    await assertFails(saveTeam('red', 'Crimson', 'Red'));
    await assertFails(deleteTeam('red', 'Red'));
    await assertFails(saveTeam('green', 'Green'));
    const second = 'games/second';
    await assertSucceeds(set(ref(db('host'), second), { ...game(), code: '654321' }));
    await assertSucceeds(saveTeam('red', 'Red', undefined, 'host', second));
  });
  it('rejects pre-populated team records, reservations and missing team index version on creation', async () => {
    const g = game();
    await assertFails(set(ref(db('host'), path), { ...g, teams: { red: { name: 'Red', nameKey: 'n:red' } } }));
    await assertFails(set(ref(db('host'), path), { ...g, teamNames: { 'n:red': 'red' } }));
    const { teamNameIndexVersion: _, ...legacy } = g;
    await assertFails(set(ref(db('host'), path), legacy));
  });
  it('keeps all buzzers locked through a correct or incorrect judgement until the host continues', async () => {
    const g = await seed(false),
      r = path + '/state/buzz';
    await assertSucceeds(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: g.state.generation }));
    const current = (await get(ref(db('host'), path))).val() as Game;
    const incorrect = transition(current.state, 'incorrect', current);
    await assertSucceeds(set(ref(db('host'), path + '/state'), incorrect));
    await assertFails(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: incorrect.generation }));
    await assertFails(set(ref(db('b'), r), { playerId: 'b', competitorId: 'blue', generation: incorrect.generation }));
    const reopened = transition(incorrect, 'reopen', current);
    await assertFails(set(ref(db('a'), path + '/state'), reopened));
    await assertSucceeds(set(ref(db('host'), path + '/state'), reopened));
    await assertSucceeds(
      set(ref(db('b'), r), { playerId: 'b', competitorId: 'blue', generation: reopened.generation }),
    );
    const latest = (await get(ref(db('host'), path))).val() as Game;
    const correct = transition(latest.state, 'correct', latest);
    await assertSucceeds(set(ref(db('host'), path + '/state'), correct));
    await assertFails(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: correct.generation }));
    await assertFails(set(ref(db('b'), r), { playerId: 'b', competitorId: 'blue', generation: correct.generation }));
    const next = transition(correct, 'next', latest);
    await assertSucceeds(set(ref(db('host'), path + '/state'), next));
    await assertSucceeds(set(ref(db('a'), r), { playerId: 'a', competitorId: 'red', generation: next.generation }));
  });
  it('rejects pre-populated player records at game creation', async () => {
    const g = game();
    await assertFails(
      set(ref(db('host'), path), { ...g, players: { a: { name: 'Fake', teamId: 'red', joinedAt: Date.now() } } }),
    );
  });
});

describe('Display pairing security', () => {
  const token = 'a'.repeat(32),
    gameId = 'b'.repeat(32);
  const ticket = 'displayPairs/' + token,
    gamePath = 'games/' + gameId;
  const tv = () => ref(db('tv'), ticket);
  const claim = (uid: string, id = gameId) => set(ref(db(uid), ticket + '/gameId'), id);
  const create = () => set(tv(), { owner: 'tv', createdAt: serverTimestamp() });
  it('allows a TV to create and read only its own pairing ticket', async () => {
    await assertSucceeds(create());
    await assertSucceeds(get(tv()));
    await assertFails(get(ref(db('host'), ticket)));
    await assertFails(get(ref(db('tv'), 'displayPairs')));
    await assertFails(get(ref(env.unauthenticatedContext().database(), ticket)));
    await assertFails(set(ref(db('viewer'), ticket), { owner: 'viewer', createdAt: serverTimestamp() }));
    await assertFails(remove(ref(db('viewer'), ticket)));
    await assertSucceeds(remove(tv()));
  });
  it('lets only an authenticated active game host connect the display, once', async () => {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), gamePath), g));
    await assertSucceeds(join('player', 'Alice', undefined, gamePath));
    await assertSucceeds(create());
    await assertFails(claim('player'));
    await assertFails(claim('viewer'));
    await assertFails(claim('tv'));
    await assertFails(set(ref(env.unauthenticatedContext().database(), ticket + '/gameId'), gameId));
    await assertSucceeds(claim('host'));
    expect((await get(tv())).val().gameId).toBe(gameId);
    await assertFails(claim('host'));
    await assertFails(set(ref(db('host'), ticket + '/createdAt'), serverTimestamp()));
    await assertSucceeds(remove(tv()));
  });
  it('rejects expired, ended and nonexistent games and pairing tickets', async () => {
    await assertSucceeds(create());
    await assertFails(claim('host'));
    const ended = game();
    ended.state.phase = 'ended';
    await env.withSecurityRulesDisabled(async (ctx) => {
      await set(ref(ctx.database(), gamePath), ended);
    });
    await assertFails(claim('host'));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await set(ref(ctx.database(), gamePath), { ...game(), expiresAt: Date.now() - 1 });
    });
    await assertFails(claim('host'));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await set(ref(ctx.database(), gamePath), game());
      await set(ref(ctx.database(), ticket), { owner: 'tv', createdAt: Date.now() - 301000 });
    });
    await assertFails(claim('host'));
    await assertSucceeds(remove(tv()));
    await assertFails(claim('host'));
  });
  it('rejects forged ownership, timestamps, malformed tickets and preassigned games', async () => {
    await assertFails(set(tv(), { owner: 'other', createdAt: serverTimestamp() }));
    await assertFails(set(tv(), { owner: 'tv', createdAt: Date.now() + 1000000 }));
    await assertFails(set(tv(), { owner: 'tv', createdAt: Date.now() - 300000 }));
    await assertFails(set(tv(), { owner: 'tv', createdAt: serverTimestamp(), gameId }));
    await assertFails(set(tv(), { owner: 'tv', createdAt: serverTimestamp(), extra: true }));
    await assertFails(set(ref(db('tv'), 'displayPairs/short'), { owner: 'tv', createdAt: serverTimestamp() }));
  });
});

describe('partial game settings autosave', () => {
  it('updates game mode and other individual settings for players while rejecting invalid and non-host edits', async () => {
    const g = game();
    await assertSucceeds(set(ref(db('host'), path), g));
    const settings = path + '/settings';
    await assertFails(update(ref(db('viewer'), settings), { mode: 'individual' }));
    await assertSucceeds(update(ref(db('host'), settings), { mode: 'individual' }));
    expect((await get(ref(db('viewer'), settings))).val().mode).toBe('individual');
    expect((await get(ref(db('viewer'), settings))).val().correctPoints).toBe(g.settings.correctPoints);
    await assertFails(update(ref(db('host'), settings), { correctPoints: 101 }));
    await assertSucceeds(update(ref(db('host'), settings), { correctPoints: 3, eliminateOnIncorrect: false }));
    const current = (await get(ref(db('host'), path))).val() as Game;
    expect(current.settings).toMatchObject({ mode: 'individual', correctPoints: 3, eliminateOnIncorrect: false });
    await assertSucceeds(join('a', 'Alice'));
    await assertSucceeds(join('b', 'Bob'));
    const populated = (await get(ref(db('host'), path))).val() as Game;
    await assertSucceeds(set(ref(db('host'), path + '/state'), transition(populated.state, 'start', populated)));
    await assertFails(update(ref(db('host'), settings), { mode: 'teams' }));
    await assertFails(update(ref(db('host'), settings), { mode: 'teams', correctPoints: 5 }));
    await assertSucceeds(update(ref(db('host'), settings), { correctPoints: 5, incorrectPoints: -2 }));
    expect((await get(ref(db('viewer'), settings))).val()).toMatchObject({
      mode: 'individual',
      correctPoints: 5,
      incorrectPoints: -2,
    });
  });
});

describe('live settings permissions', () => {
  it('allows all non-mode settings in every live phase, but rejects non-host, invalid and ended edits', async () => {
    const g = await seed();
    const settings = path + '/settings';
    for (const phase of ['open', 'final', 'judged', 'paused'] as const) {
      await assertSucceeds(set(ref(db('host'), path + '/state'), { ...g.state, phase }));
      const changes = {
        correctPoints: 5,
        incorrectPoints: -3,
        eliminateOnIncorrect: false,
        answerTimeSeconds: 15,
        skipFinalBuzz: false,
        midGameJoin: true,
        sound: false,
        displayAnimations: false,
        gameSoundEffects: false,
        countdownSoundEffects: false,
      };
      await assertSucceeds(update(ref(db('host'), settings), changes));
      expect((await get(ref(db('viewer'), settings))).val()).toMatchObject(changes);
      await assertFails(update(ref(db('viewer'), settings), { correctPoints: 7 }));
      await assertFails(update(ref(db('host'), settings), { mode: 'individual' }));
      await assertFails(update(ref(db('host'), settings), { incorrectPoints: 1 }));
      await assertFails(update(ref(db('host'), settings), { answerTimeSeconds: 16 }));
    }
    await assertSucceeds(set(ref(db('host'), path + '/state'), { ...g.state, phase: 'ended' }));
    await assertFails(update(ref(db('host'), settings), { correctPoints: 8 }));
    await assertFails(update(ref(db('host'), settings), { mode: 'individual' }));
  });
  it('admits new players when enabled mid-game and prevents further joins when disabled again', async () => {
    await seed();
    await assertFails(join('late', 'Late', 'red'));
    await assertSucceeds(set(ref(db('host'), path + '/settings/midGameJoin'), true));
    await assertSucceeds(join('late', 'Late', 'red'));
    await assertSucceeds(set(ref(db('host'), path + '/settings/midGameJoin'), false));
    await assertFails(join('later', 'Later', 'blue'));
    await assertSucceeds(set(ref(db('late'), path + '/presence/late/returning'), true));
  });
});

describe('connected display management security', () => {
  const displayId = 'a'.repeat(32),
    otherId = 'b'.repeat(32);
  const displayPath = path + '/displays/' + displayId;
  it('allows independent screen connections without registering players', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    const tv = db('tv');
    await assertSucceeds(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(set(ref(tv, displayPath + '/online'), true));
    const second = path + '/displays/' + otherId;
    await assertSucceeds(set(ref(tv, second), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(set(ref(tv, second + '/online'), true));
    const g = (await get(ref(db('host'), path))).val();
    expect(g.players).toBeUndefined();
    expect(g.state).toEqual(initialState());
    expect(Object.keys(g.displays)).toHaveLength(2);
    await assertSucceeds(remove(ref(tv, displayPath + '/online')));
    expect((await get(ref(db('host'), displayPath))).val().online).toBeUndefined();
    expect((await get(ref(db('host'), second + '/online'))).val()).toBe(true);
  });
  it('only the game host can remove a display and a removed session cannot reconnect', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    const tv = db('tv');
    await assertSucceeds(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(set(ref(tv, displayPath + '/online'), true));
    await assertFails(set(ref(db('viewer'), displayPath + '/removed'), true));
    await assertFails(set(ref(tv, displayPath + '/removed'), true));
    await assertFails(remove(ref(db('viewer'), displayPath + '/online')));
    await assertFails(set(ref(db('host'), displayPath + '/online'), false));
    await assertSucceeds(set(ref(db('host'), displayPath + '/removed'), true));
    expect((await get(ref(tv, displayPath + '/removed'))).val()).toBe(true);
    await assertSucceeds(remove(ref(tv, displayPath + '/online')));
    await assertFails(set(ref(tv, displayPath + '/online'), true));
    await assertFails(remove(ref(tv, displayPath + '/removed')));
    await assertFails(remove(ref(tv, displayPath)));
    await assertFails(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(set(ref(tv, path + '/displays/' + otherId), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(set(ref(tv, path + '/displays/' + otherId + '/online'), true));
  });
  it('rejects forged, prepopulated or malformed display registrations', async () => {
    await assertFails(
      set(ref(db('host'), path), { ...game(), displays: { [displayId]: { owner: 'host', joinedAt: Date.now() } } }),
    );
    await assertSucceeds(set(ref(db('host'), path), game()));
    const tv = db('tv');
    await assertFails(set(ref(tv, displayPath), { owner: 'other', joinedAt: serverTimestamp() }));
    await assertFails(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp(), online: true }));
    await assertFails(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp(), removed: true }));
    await assertFails(set(ref(tv, displayPath), { owner: 'tv', joinedAt: Date.now() + 100000 }));
    await assertFails(set(ref(tv, path + '/displays/bad-id'), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertFails(set(ref(db('host'), displayPath + '/removed'), true));
    await assertFails(set(ref(tv, displayPath + '/online'), true));
    await assertFails(
      set(ref(env.unauthenticatedContext().database(), displayPath), { owner: 'tv', joinedAt: serverTimestamp() }),
    );
  });
  it('clears only the online marker when a screen disconnects and permits reconnecting', async () => {
    await assertSucceeds(set(ref(db('host'), path), game()));
    const tv = db('tv'),
      host = db('host');
    const online = ref(tv, displayPath + '/online');
    await assertSucceeds(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(onDisconnect(online).remove());
    await assertSucceeds(set(online, true));
    try {
      goOffline(tv);
      await vi.waitFor(async () => expect((await get(ref(host, displayPath + '/online'))).exists()).toBe(false), {
        timeout: 7000,
        interval: 100,
      });
      expect((await get(ref(host, displayPath + '/owner'))).val()).toBe('tv');
    } finally {
      goOnline(tv);
    }
    await assertSucceeds(onDisconnect(online).remove());
    await assertSucceeds(set(online, true));
    expect((await get(ref(host, displayPath + '/online'))).val()).toBe(true);
  });
  it('allows connected displays and host removal on the final results screen', async () => {
    const g = game();
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(set(ref(db('host'), path + '/state'), { ...initialState(), phase: 'ended' }));
    const tv = db('tv');
    await assertSucceeds(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(set(ref(tv, displayPath + '/online'), true));
    await assertSucceeds(set(ref(db('host'), displayPath + '/removed'), true));
  });
});

describe('connection recovery snapshots', () => {
  it('reattaches to a fresh complete game snapshot after disconnect, including unchanged rooms', async () => {
    const initial = await seed();
    const viewer = db('viewer'),
      host = db('host');
    let online = false,
      snapshot: Game | undefined,
      firstGeneration: number | undefined;
    const stopConnection = onValue(ref(viewer, '.info/connected'), (s) => {
      online = s.val() === true;
    });
    let stopRoom = () => {};
    const watch = () => {
      snapshot = undefined;
      firstGeneration = undefined;
      stopRoom = onValue(ref(viewer, path), (s) => {
        snapshot = s.val() as Game;
        firstGeneration ??= snapshot.state.generation;
      });
    };
    const waitOnline = (expected: boolean) =>
      vi.waitFor(() => expect(online).toBe(expected), { timeout: 7000, interval: 50 });
    const waitGeneration = (generation: number) =>
      vi.waitFor(() => expect(snapshot?.state.generation).toBe(generation), { timeout: 7000, interval: 50 });
    try {
      await waitOnline(true);
      watch();
      await waitGeneration(initial.state.generation);
      stopRoom();
      goOffline(viewer);
      await waitOnline(false);
      const next = transition(initial.state, 'next', initial);
      await assertSucceeds(set(ref(host, path + '/state'), next));
      goOnline(viewer);
      await waitOnline(true);
      watch();
      await waitGeneration(next.generation);
      expect(snapshot?.state.question).toBe(2);
      expect(firstGeneration).toBe(next.generation);
      // Even without intervening game writes, a newly attached listener must receive data.
      stopRoom();
      goOffline(viewer);
      await waitOnline(false);
      goOnline(viewer);
      await waitOnline(true);
      watch();
      await waitGeneration(next.generation);
    } finally {
      stopRoom();
      stopConnection();
      goOnline(viewer);
    }
  }, 30000);
});

describe('mid-game player admission', () => {
  it.each(['individual', 'teams'] as const)(
    'blocks late %s membership and name reservations when the setting is switched off',
    async (mode) => {
      const g = game();
      g.settings.mode = mode;
      g.settings.midGameJoin = true;
      await assertSucceeds(set(ref(db('host'), path), g));
      if (mode === 'teams') {
        await saveTeam('red', 'Red');
        await saveTeam('blue', 'Blue');
      }
      const red = mode === 'teams' ? 'red' : undefined,
        blue = mode === 'teams' ? 'blue' : undefined;
      await assertSucceeds(join('a', 'Alice', red));
      await assertSucceeds(join('b', 'Bob', blue));
      await assertSucceeds(set(ref(db('host'), path + '/settings/midGameJoin'), false));
      const before = (await get(ref(db('host'), path))).val() as Game;
      expect(before.settings.midGameJoin).toBe(false);
      const started = transition(before.state, 'start', before);
      for (const phase of ['open', 'final', 'judged', 'paused', 'ended'] as const) {
        await assertSucceeds(set(ref(db('host'), path + '/state'), { ...started, phase }));
        await assertFails(join('late', 'Late', red));
        await assertFails(set(ref(db('late'), path + '/playerNames/n:late'), 'late'));
        if (phase === 'ended') await assertFails(set(ref(db('host'), path + '/settings/midGameJoin'), true));
        else {
          await assertSucceeds(set(ref(db('host'), path + '/settings/midGameJoin'), true));
          await assertSucceeds(set(ref(db('host'), path + '/settings/midGameJoin'), false));
        }
      }
      const after = (await get(ref(db('host'), path))).val() as Game;
      expect(after.players).toEqual(before.players);
      expect(after.playerNames).toEqual(before.playerNames);
      // Returning registered players and read-only displays remain available.
      await assertSucceeds(set(ref(db('a'), path + '/presence/a/reconnected'), true));
      await assertSucceeds(get(ref(db('viewer'), path)));
    },
  );
  it.each(['individual', 'teams'] as const)(
    'permits new %s memberships during live play when explicitly enabled but not after end',
    async (mode) => {
      const g = game();
      g.settings.mode = mode;
      g.settings.midGameJoin = true;
      await assertSucceeds(set(ref(db('host'), path), g));
      if (mode === 'teams') {
        await saveTeam('red', 'Red');
        await saveTeam('blue', 'Blue');
      }
      const red = mode === 'teams' ? 'red' : undefined,
        blue = mode === 'teams' ? 'blue' : undefined;
      await assertSucceeds(join('a', 'Alice', red));
      await assertSucceeds(join('b', 'Bob', blue));
      const room = (await get(ref(db('host'), path))).val() as Game;
      const started = transition(room.state, 'start', room);
      for (const phase of ['open', 'final', 'judged', 'paused'] as const) {
        await assertSucceeds(set(ref(db('host'), path + '/state'), { ...started, phase }));
        await assertSucceeds(join('late-' + phase, 'Late ' + phase, red));
      }
      await assertSucceeds(set(ref(db('host'), path + '/state'), { ...started, phase: 'ended' }));
      await assertFails(join('late-ended', 'Late ended', red));
    },
  );
});

describe('closing an unstarted lobby', () => {
  const codePath = 'codes/123456';
  async function lobby() {
    const g = game();
    g.settings.mode = 'individual';
    await assertSucceeds(set(ref(db('host'), path), g));
    await assertSucceeds(set(ref(db('host'), codePath), { gameId: id, owner: 'host', expiresAt: g.expiresAt }));
    await assertSucceeds(join('a', 'Alice'));
    await assertSucceeds(join('b', 'Bob'));
    return (await get(ref(db('host'), path))).val() as Game;
  }
  const close = (uid: string) => update(ref(db(uid)), { [path]: null, [codePath]: null });
  it('atomically closes a lobby, frees its PIN and disconnects connected player and display listeners', async () => {
    await lobby();
    const tv = db('tv'),
      player = db('a');
    const displayId = 'a'.repeat(32),
      displayPath = path + '/displays/' + displayId;
    await assertSucceeds(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp() }));
    await assertSucceeds(set(ref(tv, displayPath + '/online'), true));
    await assertSucceeds(set(ref(player, path + '/presence/a/session'), true));
    let playerReady = false,
      tvReady = false,
      playerGone = false,
      tvGone = false;
    const stopPlayer = onValue(
      ref(player, path),
      (s) => {
        if (s.exists()) playerReady = true;
        else playerGone = true;
      },
      () => {
        playerGone = true;
      },
    );
    const stopTv = onValue(
      ref(tv, path),
      (s) => {
        if (s.exists()) tvReady = true;
        else tvGone = true;
      },
      () => {
        tvGone = true;
      },
    );
    try {
      await vi.waitFor(() => expect(playerReady && tvReady).toBe(true), { timeout: 7000, interval: 50 });
      await assertFails(close('a'));
      await assertFails(close('tv'));
      await assertFails(remove(ref(db('host'), codePath)));
      await assertSucceeds(close('host'));
      await vi.waitFor(() => expect(playerGone && tvGone).toBe(true), { timeout: 7000, interval: 50 });
      expect((await get(ref(db('host'), codePath))).exists()).toBe(false);
      await assertFails(get(ref(player, path)));
      await assertFails(join('late', 'Late'));
      await assertFails(set(ref(tv, displayPath), { owner: 'tv', joinedAt: serverTimestamp() }));
      // The PIN is immediately reusable by a new lobby.
      const fresh = { ...game(), code: '123456', owner: 'other' };
      await assertSucceeds(set(ref(db('other'), 'games/new-room'), fresh));
      await assertSucceeds(
        set(ref(db('other'), codePath), { gameId: 'new-room', owner: 'other', expiresAt: fresh.expiresAt }),
      );
    } finally {
      stopPlayer();
      stopTv();
    }
  });
  it('protects a game that started before a stale close request and retains its PIN', async () => {
    const room = await lobby();
    await assertSucceeds(set(ref(db('host'), path + '/state'), transition(room.state, 'start', room)));
    await assertFails(close('host'));
    await assertFails(remove(ref(db('host'), path)));
    expect((await get(ref(db('host'), codePath))).val().gameId).toBe(id);
    expect((await get(ref(db('host'), path + '/state/phase'))).val()).toBe('open');
  });
  it('retains expiry cleanup for previously started rooms', async () => {
    const room = await lobby();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const d = ctx.database();
      await update(ref(d), {
        [path + '/state']: transition(room.state, 'start', room),
        [path + '/expiresAt']: Date.now() - 1,
        [codePath + '/expiresAt']: Date.now() - 1,
      });
    });
    await assertSucceeds(close('host'));
    expect((await get(ref(db('host'), codePath))).exists()).toBe(false);
  });
});

describe('logical game timeouts', () => {
  const codePath = 'codes/123456';
  const age = async (changes: Record<string, unknown>) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await update(ref(ctx.database(), path), changes);
    });
  async function room(started = false) {
    const g = game();
    g.settings.mode = 'individual';
    g.timeoutVersion = 1;
    await assertSucceeds(
      set(ref(db('host'), path), { ...g, activityAt: serverTimestamp(), offlineAt: serverTimestamp() }),
    );
    await assertSucceeds(set(ref(db('host'), codePath), { gameId: id, owner: 'host', expiresAt: g.expiresAt }));
    await assertSucceeds(set(ref(db('host'), path + '/presence/host/tab'), true));
    for (const [uid, name] of [
      ['a', 'Alice'],
      ['b', 'Bob'],
    ]) {
      await assertSucceeds(
        update(ref(db(uid), path), {
          [`players/${uid}`]: { name, nameKey: playerNameKey(name), joinedAt: Date.now() },
          [`playerNames/${playerNameKey(name)}`]: uid,
          activityAt: serverTimestamp(),
        }),
      );
    }
    const current = (await get(ref(db('host'), path))).val() as Game;
    if (started) {
      current.state = transition(current.state, 'start', current);
      await assertSucceeds(set(ref(db('host'), path + '/state'), { ...current.state, activityAt: serverTimestamp() }));
    }
    return current;
  }
  it('uses the last disconnect, ignores displays, and prohibits revival after five minutes offline', async () => {
    await room();
    await assertSucceeds(set(ref(db('a'), path + '/presence/a/tab'), true));
    await assertSucceeds(update(ref(db('host'), path), { 'presence/host/tab': null, offlineAt: serverTimestamp() }));
    // A player still connected keeps the offline timer from closing the room.
    await age({ createdAt: Date.now() - 600000, offlineAt: Date.now() - 600000 });
    await assertFails(remove(ref(db('viewer'), path)));
    await assertSucceeds(update(ref(db('a'), path), { 'presence/a/tab': null, offlineAt: serverTimestamp() }));
    await assertSucceeds(set(ref(db('a'), path + '/presence/a/new'), true));
    await assertSucceeds(update(ref(db('a'), path), { 'presence/a/new': null, offlineAt: serverTimestamp() }));
    await assertSucceeds(
      set(ref(db('tv'), path + '/displays/' + 'a'.repeat(32)), { owner: 'tv', joinedAt: serverTimestamp() }),
    );
    await assertSucceeds(set(ref(db('tv'), path + '/displays/' + 'a'.repeat(32) + '/online'), true));
    await age({ offlineAt: Date.now() - 360000 });
    await assertFails(set(ref(db('host'), path + '/presence/host/return'), true));
    await assertFails(set(ref(db('a'), path + '/offlineAt'), serverTimestamp()));
    await assertFails(set(ref(db('host'), path + '/settings/correctPoints'), 5));
    await assertSucceeds(remove(ref(db('tv'), path)));
    await assertSucceeds(remove(ref(db('tv'), codePath)));
  });
  it('keeps a timed-out started game readable for results, blocks writes and permits PIN reassignment', async () => {
    const g = await room(true);
    await age({
      createdAt: Date.now() - 1860000,
      activityAt: Date.now() - 1860000,
      'state/activityAt': Date.now() - 1860000,
    });
    await assertFails(
      set(ref(db('a'), path + '/state/buzz'), {
        playerId: 'a',
        competitorId: 'a',
        generation: g.state.generation,
        acceptedAt: serverTimestamp(),
      }),
    );
    await assertFails(set(ref(db('host'), path + '/state/activityAt'), serverTimestamp()));
    await assertFails(set(ref(db('host'), path + '/activityAt'), serverTimestamp()));
    await assertFails(remove(ref(db('viewer'), path)));
    expect((await get(ref(db('host'), path))).val().state.phase).toBe('open');
    const fresh = { ...game(), owner: 'other', timeoutVersion: 1 };
    await assertSucceeds(
      set(ref(db('other'), 'games/new-room'), {
        ...fresh,
        activityAt: serverTimestamp(),
        offlineAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      set(ref(db('other'), codePath), { gameId: 'new-room', owner: 'other', expiresAt: fresh.expiresAt }),
    );
    await assertFails(remove(ref(db('host'), codePath)));
  });
  it('reclaims an inactive lobby PIN even when the optional state timestamps were never written', async () => {
    await room();
    const stale = Date.now() - 1860000;
    await age({ createdAt: stale, activityAt: stale });
    await assertFails(set(ref(db('host'), path + '/activityAt'), serverTimestamp()));
    await assertSucceeds(remove(ref(db('viewer'), path)));
    await assertSucceeds(remove(ref(db('viewer'), codePath)));
  });
  it('resets on an accepted buzz but not on an invalid buzz or spectator activity', async () => {
    const g = await room(true);
    await age({
      createdAt: Date.now() - 1790000,
      activityAt: Date.now() - 1790000,
      'state/activityAt': Date.now() - 1790000,
    });
    await assertFails(set(ref(db('viewer'), path + '/activityAt'), serverTimestamp()));
    await assertFails(set(ref(db('a'), path + '/activityAt'), serverTimestamp()));
    const buzz = { playerId: 'a', competitorId: 'a', generation: g.state.generation };
    await assertFails(set(ref(db('a'), path + '/state/buzz'), buzz));
    await assertFails(set(ref(db('a'), path + '/state/buzz'), { ...buzz, acceptedAt: Date.now() + 60000 }));
    await assertSucceeds(set(ref(db('a'), path + '/state/buzz'), { ...buzz, acceptedAt: serverTimestamp() }));
    await age({
      createdAt: Date.now() - 1860000,
      activityAt: Date.now() - 1860000,
      'state/activityAt': Date.now() - 1860000,
    });
    await assertSucceeds(
      update(ref(db('host'), path), { 'settings/correctPoints': 3, activityAt: serverTimestamp() }),
    );
    await assertFails(remove(ref(db('viewer'), codePath)));
  });
  it('registers an on-disconnect update before presence and records the server disconnect time', async () => {
    const g = game();
    g.timeoutVersion = 1;
    const host = db('host');
    await assertSucceeds(set(ref(host, path), { ...g, activityAt: serverTimestamp(), offlineAt: serverTimestamp() }));
    await age({ offlineAt: Date.now() - 10000 });
    await assertSucceeds(
      onDisconnect(ref(host, path)).update({ 'presence/host/tab': null, offlineAt: serverTimestamp() }),
    );
    await assertSucceeds(set(ref(host, path + '/presence/host/tab'), true));
    goOffline(host);
    try {
      await vi.waitFor(
        async () => {
          const snapshot = (await get(ref(db('viewer'), path))).val() as Game;
          expect(snapshot.presence).toBeUndefined();
          expect(snapshot.offlineAt).toBeGreaterThan(Date.now() - 8000);
        },
        { timeout: 7000, interval: 100 },
      );
    } finally {
      goOnline(host);
    }
  });
});

describe('question clock access', () => {
  it('accepts host timing writes but prevents players and spectators modifying the clock or results', async () => {
    const g = await seed();
    const stateRef = ref(db('host'), path + '/state');
    const state = { ...g.state, questionClock: { elapsedMs: 0, openedAt: serverTimestamp() } };
    await assertSucceeds(set(stateRef, state));
    const current = (await get(ref(db('host'), path))).val() as Game;
    expect(current.state.questionClock?.openedAt).toBeGreaterThan(0);
    await assertFails(set(ref(db('a'), path + '/state/questionClock/elapsedMs'), 1000));
    await assertFails(
      set(ref(db('viewer'), path + '/state/questionTimes/q1'), { question: 1, elapsedMs: 0, outcome: 'correct' }),
    );
    await assertSucceeds(
      set(ref(db('a'), path + '/state/buzz'), {
        playerId: 'a',
        competitorId: 'red',
        generation: g.state.generation,
        acceptedAt: serverTimestamp(),
      }),
    );
    const buzzed = (await get(ref(db('host'), path))).val() as Game;
    await assertSucceeds(set(stateRef, transition(buzzed.state, 'correct', buzzed)));
    expect((await get(ref(db('viewer'), path + '/state/questionTimes/q1'))).val()).toMatchObject({
      question: 1,
      outcome: 'correct',
      competitorName: 'Red',
    });
  });
});

describe('question countdown permissions and deadlines', () => {
  it('only lets the host save valid question timer preferences, including during play', async () => {
    await seed();
    const host = ref(db('host'), path + '/settings');
    await assertSucceeds(update(host, { questionTimerEnabled: true, questionTimeLimitSeconds: 60 }));
    for (const value of [0, 10, 120])
      await assertSucceeds(set(ref(db('host'), path + '/settings/questionTimeLimitSeconds'), value));
    for (const value of [9, 121, -1, 10.5, '60'])
      await assertFails(set(ref(db('host'), path + '/settings/questionTimeLimitSeconds'), value));
    await assertFails(set(ref(db('host'), path + '/settings/questionTimerEnabled'), 'true'));
    await assertFails(set(ref(db('a'), path + '/settings/questionTimerEnabled'), false));
    await assertFails(set(ref(db('viewer'), path + '/settings/questionTimeLimitSeconds'), 30));
  });
  it('rejects early auto-elimination and late buzzes, accepts server-expired questions and allows the next question', async () => {
    await seed();
    const host = db('host'),
      stateRef = ref(host, path + '/state');
    const read = async () => (await get(ref(host, path))).val() as Game;
    await assertSucceeds(
      update(ref(host, path + '/settings'), { questionTimerEnabled: true, questionTimeLimitSeconds: 10 }),
    );
    const setup = await read();
    const open = transition(setup.state, 'restart', setup);
    await assertSucceeds(
      set(stateRef, { ...open, questionClock: { ...open.questionClock!, openedAt: serverTimestamp() } }),
    );
    let current = await read();
    const early = transition(
      current.state,
      'question-timeout',
      current,
      current.state.questionClock!.openedAt! + 10001,
    );
    await assertFails(set(stateRef, early));
    // Age the server's stored open window instead of sleeping for the countdown.
    await assertSucceeds(set(ref(host, path + '/state/questionClock/openedAt'), Date.now() - 11000));
    current = await read();
    const buzz = {
      playerId: 'a',
      competitorId: 'red',
      generation: current.state.generation,
      acceptedAt: serverTimestamp(),
    };
    await assertFails(set(ref(db('a'), path + '/state/buzz'), buzz));
    const expired = transition(current.state, 'question-timeout', current);
    await assertFails(set(ref(db('a'), path + '/state'), expired));
    await assertSucceeds(set(stateRef, expired));
    const judged = await read();
    expect(judged.state.questionTimedOut).toBe(true);
    expect(judged.state.excluded).toEqual({ red: true, blue: true });
    expect(judged.state.questionTimes?.q1).toMatchObject({ outcome: 'timed-out', elapsedMs: 10000 });
    expect(judged.state.completed).toBe(1);
    const next = transition(judged.state, 'next', judged);
    await assertSucceeds(
      set(stateRef, { ...next, questionClock: { ...next.questionClock!, openedAt: serverTimestamp() } }),
    );
    current = await read();
    // Undoing Next question may return to the resolved timeout result.
    await assertSucceeds(set(stateRef, transition(current.state, 'undo', current)));
    expect((await read()).state.questionTimedOut).toBe(true);
  });
  it('accepts an on-time timestamped buzz but rejects legacy untimestamped buzzes in a limited question', async () => {
    const g = await seed();
    const host = db('host'),
      stateRef = ref(host, path + '/state');
    const fresh = { ...g.state, questionClock: { elapsedMs: 0, limitMs: 120000, openedAt: serverTimestamp() } };
    await assertSucceeds(set(stateRef, fresh));
    const buzz = { playerId: 'a', competitorId: 'red', generation: g.state.generation };
    await assertFails(set(ref(db('a'), path + '/state/buzz'), buzz));
    await assertSucceeds(set(ref(db('a'), path + '/state/buzz'), { ...buzz, acceptedAt: serverTimestamp() }));
    const current = (await get(ref(host, path))).val() as Game;
    const answer = transition(current.state, 'correct', current, Date.now() + 130000);
    await assertSucceeds(set(stateRef, answer));
    expect((await get(ref(host, path + '/state/questionTimes/q1'))).val()).toMatchObject({ outcome: 'correct' });
  });
});
