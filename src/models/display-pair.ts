/** A temporary pairing ticket created by a display and claimed by its host. */
export interface DisplayPair {
  owner: string;
  createdAt: number;
  gameId?: string;
}
