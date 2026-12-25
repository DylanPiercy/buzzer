export type ConnectionStatus = 'connecting' | 'lost' | 'reconnecting' | 'syncing' | 'restored' | 'connected';

const lostDuration = 1800;
const restoredDuration = 4000;

export const connectionLabels: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  lost: 'Connection lost',
  reconnecting: 'Reconnecting…',
  syncing: 'Synchronising…',
  restored: 'Connection restored',
  connected: 'Connected',
};

/** A Firebase transport connection is not the same as a synchronised game. */
export class ConnectionRecovery {
  private online = false;
  private everOnline = false;
  private waitingForRoom = false;
  private recovering = false;
  private lostAt = 0;
  private restoredUntil = 0;

  get transportUp() {
    return this.online;
  }
  get ready() {
    return this.online && !this.waitingForRoom;
  }

  transport(online: boolean, now: number) {
    if (this.online === online) return;
    this.online = online;
    if (!online) {
      this.recovering = this.everOnline;
      this.lostAt = now;
      this.restoredUntil = 0;
    } else {
      this.everOnline = true;
      this.finishRecovery(now);
    }
  }

  waitForRoom() {
    this.waitingForRoom = true;
    this.restoredUntil = 0;
  }

  roomReady(now: number) {
    this.waitingForRoom = false;
    this.finishRecovery(now);
  }

  /** An unavailable room is not a successful game recovery. */
  roomUnavailable() {
    this.waitingForRoom = false;
    this.recovering = false;
    this.restoredUntil = 0;
  }

  private finishRecovery(now: number) {
    if (this.ready && this.recovering) {
      this.recovering = false;
      this.restoredUntil = now + restoredDuration;
    }
  }

  status(now: number): ConnectionStatus {
    if (!this.online) {
      if (!this.everOnline) return 'connecting';
      return now - this.lostAt < lostDuration ? 'lost' : 'reconnecting';
    }
    if (this.waitingForRoom) return 'syncing';
    return now < this.restoredUntil ? 'restored' : 'connected';
  }
}
