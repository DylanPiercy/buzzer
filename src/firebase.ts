/** Public entry point. Implementations are organised by responsibility. */
export { identity, monitorConnection, now } from './services/firebase/client';
export {
  hostedHistoryKey,
  hostedRooms,
  rememberParticipation,
  hideHostedRoom,
  cleanupTimedOutGame,
  refreshHostedRooms,
  closeLobby,
  createOrResumeGame,
  createGame,
  findGame,
  findPlayerGame,
  watchGame,
} from './services/firebase/rooms';
export {
  pairLifetimeMs,
  createDisplayPair,
  watchDisplayPair,
  pairableGames,
  connectDisplay,
  trackDisplay,
  removeDisplay,
} from './services/firebase/displays';
export { type DisplayPair } from './models/display-pair';
export {
  join,
  changePlayerName,
  changePlayerTeam,
  addTeam,
  removeTeam,
  removePlayer,
  movePlayer,
} from './services/firebase/players';
export { presence } from './services/firebase/presence';
export { saveSettings, buzz, hostAction } from './services/firebase/gameplay';
