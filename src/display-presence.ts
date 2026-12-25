export interface DisplayConnection {
  owner: string;
  joinedAt: number;
  online?: boolean;
  removed?: boolean;
}

export interface ConnectedDisplay {
  id: string;
  name: string;
}

export function connectedDisplays(displays: Record<string, DisplayConnection> = {}): ConnectedDisplay[] {
  // Retain the ordinal of disconnected/removed screens for the lifetime of the game.
  return Object.entries(displays)
    .sort(([aId, a], [bId, b]) => a.joinedAt - b.joinedAt || aId.localeCompare(bId))
    .map(([id, display], index) => ({ id, name: `Display ${index + 1}`, display }))
    .filter(({ display }) => display.online === true && display.removed !== true)
    .map(({ id, name }) => ({ id, name }));
}
