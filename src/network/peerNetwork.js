import Peer from 'peerjs';

const PEER_PREFIX = 'tank-arena-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_ONLINE_PLAYERS = 6;

export function generateRoomCode(length = 5) {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

/**
 * Abstracted P2P Network Layer using PeerJS (Host-Authoritative).
 * Encapsulates createRoom, joinRoom, sendInput, broadcastState, broadcastMaze, disconnect
 * so it can later be swapped to Socket.io without touching gameEngine or renderer.
 */
export class PeerNetwork {
  constructor() {
    this.peer = null;
    this.role = null; // 'host' | 'guest' | null
    this.roomCode = null;
    this.localId = null;
    this.inGame = false;

    // Host state
    this.hostConnections = new Map(); // peerId -> DataConnection
    this.roomPlayers = []; // [{ id, name, color, isHost, connected }]
    this.matchConfig = { targetScore: 10, itemsEnabled: true };

    // Guest state
    this.hostConn = null;
    this.pingInterval = null;
    this.pingMs = 0;

    // Cached snapshots to prevent race conditions during Lobby -> Arena mount
    this.latestMaze = null;
    this.latestState = null;

    // Event listeners
    this.handlers = {
      onLobbyUpdate: null,
      onGameStart: null,
      onReturnToLobby: null,
      onMaze: null,
      onState: null,
      onGuestInput: null,
      onGuestLeft: null,
      onSyncRequest: null,
      onHostDisconnected: null,
      onPingUpdate: null,
      onError: null,
    };
  }

  setHandlers(partial) {
    this.handlers = { ...this.handlers, ...partial };
  }

  /**
   * Creates a new P2P room as Host with a 5-character room code.
   */
  createRoom(hostProfile, matchConfig) {
    this.disconnect();
    this.role = 'host';
    this.inGame = false;
    this.matchConfig = { ...matchConfig };

    return new Promise((resolve, reject) => {
      let attempts = 0;

      const tryCreate = () => {
        attempts += 1;
        const code = generateRoomCode(5);
        const peerId = `${PEER_PREFIX}${code}`;
        const peer = new Peer(peerId, { debug: 0 });
        this.peer = peer;

        let settled = false;
        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            this.disconnect();
            reject(new Error('Không thể kết nối máy chủ PeerJS. Vui lòng thử lại.'));
          }
        }, 12000);

        peer.on('open', (id) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          this.roomCode = code;
          this.localId = id;
          this.roomPlayers = [
            {
              id,
              name: hostProfile.name || 'Chủ phòng',
              color: hostProfile.color || '#EF4444',
              isHost: true,
              connected: true,
            },
          ];
          this._emitLobby();
          resolve({ roomCode: code, peerId: id });
        });

        peer.on('connection', (conn) => {
          this._handleIncomingGuest(conn);
        });

        peer.on('error', (err) => {
          if (!settled) {
            clearTimeout(timeout);
            if (err.type === 'unavailable-id' && attempts < 5) {
              peer.destroy();
              tryCreate();
              return;
            }
            settled = true;
            this.disconnect();
            reject(new Error(`Lỗi tạo phòng: ${err.message || err.type}`));
          } else {
            this.handlers.onError?.(`Lỗi mạng: ${err.message || err.type}`);
          }
        });
      };

      tryCreate();
    });
  }

  _handleIncomingGuest(conn) {
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'joinRequest') {
        if (this.inGame) {
          conn.send({ type: 'joinRejected', reason: 'Phòng đang trong trận đấu.' });
          setTimeout(() => conn.close(), 120);
          return;
        }
        if (this.roomPlayers.length >= MAX_ONLINE_PLAYERS) {
          conn.send({ type: 'joinRejected', reason: 'Phòng đã đầy (tối đa 6 người).' });
          setTimeout(() => conn.close(), 120);
          return;
        }

        this.hostConnections.set(conn.peer, conn);
        const guest = {
          id: conn.peer,
          name: (msg.profile?.name || 'Khách').slice(0, 18),
          color: msg.profile?.color || '#3B82F6',
          isHost: false,
          connected: true,
        };
        this.roomPlayers = [...this.roomPlayers.filter((p) => p.id !== conn.peer), guest];
        conn.send({
          type: 'joinAccepted',
          yourId: conn.peer,
          roomCode: this.roomCode,
          players: this.roomPlayers,
          matchConfig: this.matchConfig,
        });
        this._broadcastLobby();
        return;
      }

      if (msg.type === 'updateProfile') {
        this.roomPlayers = this.roomPlayers.map((p) =>
          p.id === conn.peer
            ? {
                ...p,
                name: (msg.profile?.name || p.name).slice(0, 18),
                color: msg.profile?.color || p.color,
              }
            : p
        );
        this._broadcastLobby();
        return;
      }

      if (msg.type === 'input') {
        this.handlers.onGuestInput?.(conn.peer, msg.input);
        return;
      }

      if (msg.type === 'requestSync') {
        if (this.handlers.onSyncRequest) {
          this.handlers.onSyncRequest(conn.peer);
        } else {
          // Fallback to cached snapshots if Arena handler hasn't attached yet
          if (this.latestMaze) this.sendMazeTo(conn.peer, this.latestMaze);
          if (this.latestState) this.sendStateTo(conn.peer, this.latestState);
        }
        return;
      }

      if (msg.type === 'ping') {
        if (conn.open) conn.send({ type: 'pong', t: msg.t });
      }
    });

    const onDisconnect = () => {
      if (!this.hostConnections.has(conn.peer)) return;
      const leaving = this.roomPlayers.find((p) => p.id === conn.peer);
      this.hostConnections.delete(conn.peer);
      this.roomPlayers = this.roomPlayers.filter((p) => p.id !== conn.peer);
      this._broadcastLobby();
      if (leaving) {
        this.handlers.onGuestLeft?.(leaving);
      }
    };

    conn.on('close', onDisconnect);
    conn.on('error', onDisconnect);
  }

  /**
   * Joins an existing room as Guest using the 5-character room code.
   */
  joinRoom(rawCode, guestProfile) {
    this.disconnect();
    const code = (rawCode || '').trim().toUpperCase();
    if (code.length < 4) {
      return Promise.reject(new Error('Mã phòng không hợp lệ.'));
    }

    this.role = 'guest';
    this.inGame = false;
    const hostPeerId = `${PEER_PREFIX}${code}`;

    return new Promise((resolve, reject) => {
      const peer = new Peer(undefined, { debug: 0 });
      this.peer = peer;
      let settled = false;

      const fail = (message) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.disconnect();
        reject(new Error(message));
      };

      const timeout = setTimeout(() => {
        fail('Hết thời gian kết nối. Kiểm tra lại mã phòng hoặc mạng.');
      }, 10000);

      peer.on('open', (myId) => {
        this.localId = myId;
        const conn = peer.connect(hostPeerId, { reliable: true });
        this.hostConn = conn;

        conn.on('open', () => {
          conn.send({
            type: 'joinRequest',
            profile: guestProfile,
          });
        });

        conn.on('data', (msg) => {
          if (!msg || typeof msg !== 'object') return;

          if (msg.type === 'joinAccepted') {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              this.roomCode = msg.roomCode;
              this.roomPlayers = msg.players || [];
              this.matchConfig = msg.matchConfig || this.matchConfig;
              this._startGuestPing();
              this._emitLobby();
              resolve({ roomCode: this.roomCode, peerId: myId });
            }
            return;
          }

          if (msg.type === 'joinRejected') {
            fail(msg.reason || 'Không thể vào phòng.');
            return;
          }

          if (msg.type === 'lobbyUpdate') {
            this.roomPlayers = msg.players || [];
            if (msg.matchConfig) this.matchConfig = msg.matchConfig;
            this._emitLobby();
            return;
          }

          if (msg.type === 'gameStart') {
            this.inGame = true;
            this.latestMaze = null;
            this.latestState = null;
            if (msg.players) this.roomPlayers = msg.players;
            if (msg.matchConfig) this.matchConfig = msg.matchConfig;
            this.handlers.onGameStart?.({
              players: this.roomPlayers,
              matchConfig: this.matchConfig,
            });
            return;
          }

          if (msg.type === 'returnToLobby') {
            this.inGame = false;
            this.latestMaze = null;
            this.latestState = null;
            this.handlers.onReturnToLobby?.();
            return;
          }

          if (msg.type === 'maze') {
            this.latestMaze = msg.maze;
            this.handlers.onMaze?.(msg.maze);
            return;
          }

          if (msg.type === 'state') {
            this.latestState = msg.state;
            this.handlers.onState?.(msg.state);
            return;
          }

          if (msg.type === 'pong') {
            const rtt = Math.max(1, Math.round(performance.now() - msg.t));
            this.pingMs = rtt;
            this.handlers.onPingUpdate?.(rtt);
          }
        });

        const handleHostLost = () => {
          if (!settled) {
            fail('Không thể kết nối tới chủ phòng.');
          } else {
            this._stopGuestPing();
            this.handlers.onHostDisconnected?.();
          }
        };

        conn.on('close', handleHostLost);
        conn.on('error', handleHostLost);
      });

      peer.on('error', (err) => {
        if (!settled) {
          if (err.type === 'peer-unavailable') {
            fail(`Không tìm thấy phòng "${code}". Vui lòng kiểm tra lại mã phòng.`);
          } else {
            fail(`Lỗi kết nối: ${err.message || err.type}`);
          }
        } else {
          this.handlers.onError?.(`Lỗi mạng: ${err.message || err.type}`);
        }
      });
    });
  }

  _startGuestPing() {
    this._stopGuestPing();
    const sendPing = () => {
      if (this.hostConn && this.hostConn.open) {
        this.hostConn.send({ type: 'ping', t: performance.now() });
      }
    };
    sendPing();
    this.pingInterval = setInterval(sendPing, 1500);
  }

  _stopGuestPing() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  updateLocalProfile(profile) {
    if (this.role === 'host') {
      this.roomPlayers = this.roomPlayers.map((p) =>
        p.id === this.localId
          ? { ...p, name: (profile.name || p.name).slice(0, 18), color: profile.color || p.color }
          : p
      );
      this._broadcastLobby();
    } else if (this.role === 'guest' && this.hostConn?.open) {
      this.hostConn.send({ type: 'updateProfile', profile });
    }
  }

  updateMatchConfig(matchConfig) {
    if (this.role !== 'host') return;
    this.matchConfig = { ...matchConfig };
    this._broadcastLobby();
  }

  _emitLobby() {
    this.handlers.onLobbyUpdate?.({
      roomCode: this.roomCode,
      players: [...this.roomPlayers],
      matchConfig: { ...this.matchConfig },
    });
  }

  _broadcastLobby() {
    this._emitLobby();
    const payload = {
      type: 'lobbyUpdate',
      players: this.roomPlayers,
      matchConfig: this.matchConfig,
    };
    for (const conn of this.hostConnections.values()) {
      if (conn.open) conn.send(payload);
    }
  }

  /**
   * Host starts the game for everyone in the room.
   */
  startGame() {
    if (this.role !== 'host') return;
    this.inGame = true;
    const payload = {
      type: 'gameStart',
      players: this.roomPlayers,
      matchConfig: this.matchConfig,
    };
    for (const conn of this.hostConnections.values()) {
      if (conn.open) conn.send(payload);
    }
  }

  /**
   * Host returns all players to the online lobby.
   */
  returnAllToLobby() {
    if (this.role !== 'host') return;
    this.inGame = false;
    for (const conn of this.hostConnections.values()) {
      if (conn.open) conn.send({ type: 'returnToLobby' });
    }
    this._broadcastLobby();
  }

  /**
   * Guest sends local keyboard input to Host.
   */
  sendInput(input) {
    if (this.role !== 'guest' || !this.hostConn || !this.hostConn.open) return;
    this.hostConn.send({ type: 'input', input });
  }

  /**
   * Guest requests the current maze and latest gameState from Host (prevents mount race conditions).
   */
  requestSync() {
    if (this.role !== 'guest' || !this.hostConn || !this.hostConn.open) return;
    this.hostConn.send({ type: 'requestSync' });
  }

  /**
   * Host sends maze snapshot to a single Guest.
   */
  sendMazeTo(peerId, maze) {
    if (this.role !== 'host') return;
    const conn = this.hostConnections.get(peerId);
    if (conn && conn.open) conn.send({ type: 'maze', maze });
  }

  /**
   * Host sends gameState snapshot to a single Guest.
   */
  sendStateTo(peerId, state) {
    if (this.role !== 'host') return;
    const conn = this.hostConnections.get(peerId);
    if (conn && conn.open) conn.send({ type: 'state', state });
  }

  /**
   * Host broadcasts maze walls once at the start of each round.
   */
  broadcastMaze(maze) {
    if (this.role !== 'host') return;
    this.latestMaze = maze;
    const payload = { type: 'maze', maze };
    for (const conn of this.hostConnections.values()) {
      if (conn.open) conn.send(payload);
    }
  }

  /**
   * Host broadcasts lightweight gameState snapshot to all connected Guests.
   */
  broadcastState(state) {
    if (this.role !== 'host') return;
    this.latestState = state;
    const payload = { type: 'state', state };
    for (const conn of this.hostConnections.values()) {
      if (conn.open) conn.send(payload);
    }
  }

  /**
   * Cleanly closes all connections and destroys PeerJS instance.
   */
  disconnect() {
    this._stopGuestPing();
    for (const conn of this.hostConnections.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.hostConnections.clear();

    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {
        // ignore
      }
      this.hostConn = null;
    }

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }

    this.role = null;
    this.roomCode = null;
    this.localId = null;
    this.inGame = false;
    this.roomPlayers = [];
    this.pingMs = 0;
    this.latestMaze = null;
    this.latestState = null;
  }
}
