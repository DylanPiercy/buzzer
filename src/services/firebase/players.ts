import { identity, roomRef, now } from './client';
import { get, update, serverTimestamp } from 'firebase/database';
import { type Game, playerNameKey, teamNameKey } from '../../game';
import { checkPlayerAdmission } from './rooms';
import { randomId } from '../../id';

/** Player and team membership, with atomic name reservations. */
export async function join(id: string, name: string, teamId?: string) {
  const user = await identity();
  const game = (await get(roomRef(id))).val() as Game | null;
  if (!game) throw new Error('Game not found.');
  if (checkPlayerAdmission(game, user.uid) === 'existing') return;
  name = name.trim();
  const nameKey = playerNameKey(name);
  if (game.nameIndexVersion !== 1)
    throw new Error(
      'This game was created before unique player names were introduced. Ask the host to create a new game.',
    );
  if (game.playerNames?.[nameKey]) throw new Error('That name is already in use. Please choose another.');
  try {
    // Both records are committed together; Firebase rules prevent concurrent duplicate claims.
    await update(roomRef(id), {
      [`players/${user.uid}`]: { name, nameKey, joinedAt: now(), ...(teamId ? { teamId } : {}) },
      [`playerNames/${nameKey}`]: user.uid,
      activityAt: serverTimestamp(),
    });
  } catch (error) {
    // A concurrent join may have won after our initial read.
    if (/permission.denied/i.test(String(error))) {
      const current = (await get(roomRef(id))).val() as Game | null;
      if (current && checkPlayerAdmission(current, user.uid) === 'existing') return;
      if (current?.playerNames?.[nameKey]) throw new Error('That name is already in use. Please choose another.');
    }
    throw error;
  }
}

export async function changePlayerName(id: string, name: string) {
  const user = await identity();
  name = name.trim();
  const nameKey = playerNameKey(name);
  const game = (await get(roomRef(id))).val() as Game | null;
  const player = game?.players?.[user.uid];
  if (!game || !player) throw new Error('You are no longer in this game.');
  if (game.state.phase !== 'lobby') throw new Error('Names can only be changed before the game starts.');
  if (game.nameIndexVersion !== 1 || !player.nameKey)
    throw new Error('Name changes are not supported for this older game.');
  const owner = game.playerNames?.[nameKey];
  if (owner && owner !== user.uid) throw new Error('That name is already in use. Please choose another.');
  if (player.name === name) return;
  const changes: Record<string, string | null | ReturnType<typeof serverTimestamp>> = {
    activityAt: serverTimestamp(),
    [`players/${user.uid}/name`]: name,
    [`players/${user.uid}/nameKey`]: nameKey,
  };
  if (player.nameKey !== nameKey) {
    changes[`playerNames/${player.nameKey}`] = null;
    changes[`playerNames/${nameKey}`] = user.uid;
  }
  try {
    // Release the old name and claim the new one in the same atomic operation.
    await update(roomRef(id), changes);
  } catch (error) {
    if (/permission.denied/i.test(String(error))) {
      const current = (await get(roomRef(id))).val() as Game | null;
      if (current?.playerNames?.[nameKey] && current.playerNames[nameKey] !== user.uid)
        throw new Error('That name is already in use. Please choose another.');
    }
    throw error;
  }
}

export async function changePlayerTeam(id: string, teamId: string) {
  const user = await identity();
  const game = (await get(roomRef(id))).val() as Game | null;
  const player = game?.players?.[user.uid];
  if (!game || !player || game.owner === user.uid) throw new Error('You are no longer in this game.');
  if (game.state.phase !== 'lobby') throw new Error('Teams can only be changed before the game starts.');
  if (game.settings.mode !== 'teams' || !teamId || !game.teams?.[teamId]) throw new Error('Choose an existing team.');
  if (player.teamId === teamId) return;
  await update(roomRef(id), { [`players/${user.uid}/teamId`]: teamId, activityAt: serverTimestamp() });
}

export async function addTeam(id: string, name: string, teamId?: string) {
  name = name.trim();
  const nameKey = teamNameKey(name);
  const game = (await get(roomRef(id))).val() as Game | null;
  if (!game) throw new Error('Game not found.');
  if (game.state.phase !== 'lobby') throw new Error('Teams can only be changed before the game starts.');
  if (game.teamNameIndexVersion !== 1)
    throw new Error(
      'This game was created before unique team names were introduced. Create a new game to manage teams.',
    );
  const previous = teamId ? game.teams?.[teamId] : undefined;
  if (teamId && !previous?.nameKey) throw new Error('This team no longer exists.');
  const tid = teamId ?? randomId();
  const owner = game.teamNames?.[nameKey];
  if (owner && owner !== tid) throw new Error('That team name is already in use. Please choose another.');
  if (previous?.name === name) return;
  const changes: Record<
    string,
    string | { name: string; nameKey: string } | null | ReturnType<typeof serverTimestamp>
  > = {
    activityAt: serverTimestamp(),
    [`teams/${tid}`]: { name, nameKey },
  };
  if (previous?.nameKey !== nameKey) {
    if (previous?.nameKey) changes[`teamNames/${previous.nameKey}`] = null;
    changes[`teamNames/${nameKey}`] = tid;
  }
  try {
    // A team and its unique name are created or renamed in one atomic operation.
    await update(roomRef(id), changes);
  } catch (error) {
    if (/permission.denied/i.test(String(error))) {
      const current = (await get(roomRef(id))).val() as Game | null;
      if (current?.teamNames?.[nameKey] && current.teamNames[nameKey] !== tid)
        throw new Error('That team name is already in use. Please choose another.');
    }
    throw error;
  }
}

export async function removeTeam(id: string, teamId: string) {
  const game = (await get(roomRef(id))).val() as Game | null;
  const team = game?.teams?.[teamId];
  if (!game || !team) return;
  if (game.teamNameIndexVersion !== 1 || !team.nameKey)
    throw new Error(
      'This game was created before unique team names were introduced. Create a new game to manage teams.',
    );
  if (game.state.phase !== 'lobby') throw new Error('Teams can only be changed before the game starts.');
  await update(roomRef(id), {
    [`teams/${teamId}`]: null,
    [`teamNames/${team.nameKey}`]: null,
    activityAt: serverTimestamp(),
  });
}

export async function removePlayer(id: string, uid: string) {
  const player = (await get(roomRef(id, `players/${uid}`))).val() as { nameKey?: string } | null;
  if (!player) return;
  await update(roomRef(id), {
    [`players/${uid}`]: null,
    [`presence/${uid}`]: null,
    offlineAt: serverTimestamp(),
    activityAt: serverTimestamp(),
    ...(player.nameKey ? { [`playerNames/${player.nameKey}`]: null } : {}),
  });
}

export async function movePlayer(
  id: string,
  uid: string,
  _player: { name: string; joinedAt: number },
  teamId: string,
) {
  await update(roomRef(id), { [`players/${uid}/teamId`]: teamId, activityAt: serverTimestamp() });
}
