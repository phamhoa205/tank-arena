import React, { useEffect, useRef, useState } from 'react';
import { Lobby } from './components/Lobby.jsx';
import { Arena } from './components/Arena.jsx';
import { INITIAL_AI_BOTS } from './components/AiSoloLobby.jsx';
import { COLOR_SWATCHES, INITIAL_PLAYERS } from './engine/constants.js';
import { PeerNetwork } from './network/peerNetwork.js';

const DEFAULT_ONLINE_PROFILE = {
  name: `Player ${Math.floor(10 + Math.random() * 89)}`,
  color: COLOR_SWATCHES[Math.floor(Math.random() * 6)],
  mouseControl: false,
  keys: {
    forward: 'KeyW',
    backward: 'KeyS',
    turnLeft: 'KeyA',
    turnRight: 'KeyD',
    shoot: 'Space',
  },
};

const EMPTY_ROOM = {
  status: 'idle', // 'idle' | 'creating' | 'joining' | 'connected'
  role: null,     // 'host' | 'guest' | null
  roomCode: null,
  localId: null,
  players: [],
  error: null,
};

export default function App() {
  const [screen, setScreen] = useState('lobby'); // 'lobby' | 'arena'
  const [lobbyTab, setLobbyTab] = useState('local'); // 'local' | 'online'
  const [gameMode, setGameMode] = useState('local'); // 'local' | 'online-host' | 'online-guest'

  // Local mode state
  const [localPlayers, setLocalPlayers] = useState(INITIAL_PLAYERS);
  const [localMatchConfig, setLocalMatchConfig] = useState({
    targetScore: 10,
    itemsEnabled: true,
  });

  // AI Solo (Spectator) mode state
  const [aiBots, setAiBots] = useState(INITIAL_AI_BOTS);
  const [aiMatchConfig, setAiMatchConfig] = useState({
    targetScore: 10,
    itemsEnabled: true,
  });

  // Online mode state
  const networkRef = useRef(null);
  if (!networkRef.current) {
    networkRef.current = new PeerNetwork();
  }

  const [onlineProfile, setOnlineProfile] = useState(DEFAULT_ONLINE_PROFILE);
  const [onlineMatchConfig, setOnlineMatchConfig] = useState({
    targetScore: 10,
    itemsEnabled: true,
  });
  const [roomState, setRoomState] = useState(EMPTY_ROOM);

  // Sync profile changes to room when already connected
  useEffect(() => {
    if (roomState.status === 'connected') {
      networkRef.current.updateLocalProfile({
        name: onlineProfile.name,
        color: onlineProfile.color,
      });
    }
  }, [onlineProfile.name, onlineProfile.color, roomState.status]);

  // Clean up PeerJS on app unmount
  useEffect(() => {
    const net = networkRef.current;
    return () => net.disconnect();
  }, []);

  const attachLobbyHandlers = () => {
    networkRef.current.setHandlers({
      onLobbyUpdate: ({ roomCode, players, matchConfig }) => {
        setRoomState((prev) => ({
          ...prev,
          status: 'connected',
          roomCode,
          players,
          error: null,
        }));
        if (matchConfig) setOnlineMatchConfig(matchConfig);
      },
      onGameStart: ({ players, matchConfig }) => {
        setRoomState((prev) => ({ ...prev, players }));
        if (matchConfig) setOnlineMatchConfig(matchConfig);
        setGameMode('online-guest');
        setScreen('arena');
      },
      onHostDisconnected: () => {
        networkRef.current.disconnect();
        setRoomState({
          ...EMPTY_ROOM,
          error: 'Chủ phòng đã thoát hoặc đóng phòng.',
        });
        setScreen('lobby');
      },
      onError: (msg) => {
        setRoomState((prev) => ({ ...prev, error: msg }));
      },
    });
  };

  const handleCreateRoom = async () => {
    attachLobbyHandlers();
    setRoomState({ ...EMPTY_ROOM, status: 'creating', role: 'host' });
    try {
      const { roomCode, peerId } = await networkRef.current.createRoom(
        { name: onlineProfile.name, color: onlineProfile.color },
        onlineMatchConfig
      );
      setRoomState((prev) => ({
        ...prev,
        status: 'connected',
        role: 'host',
        roomCode,
        localId: peerId,
        error: null,
      }));
    } catch (err) {
      setRoomState({
        ...EMPTY_ROOM,
        error: err?.message || 'Không thể tạo phòng.',
      });
    }
  };

  const handleJoinRoom = async (code) => {
    attachLobbyHandlers();
    setRoomState({ ...EMPTY_ROOM, status: 'joining', role: 'guest' });
    try {
      const { roomCode, peerId } = await networkRef.current.joinRoom(code, {
        name: onlineProfile.name,
        color: onlineProfile.color,
      });
      setRoomState((prev) => ({
        ...prev,
        status: 'connected',
        role: 'guest',
        roomCode,
        localId: peerId,
        error: null,
      }));
    } catch (err) {
      setRoomState({
        ...EMPTY_ROOM,
        error: err?.message || 'Không thể kết nối vào phòng.',
      });
    }
  };

  const handleLeaveRoom = () => {
    networkRef.current.disconnect();
    setRoomState(EMPTY_ROOM);
  };

  const handleUpdateOnlineMatchConfig = (cfg) => {
    setOnlineMatchConfig(cfg);
    networkRef.current.updateMatchConfig(cfg);
  };

  const handleStartOnlineGame = () => {
    if (roomState.role !== 'host' || roomState.players.length < 2) return;
    networkRef.current.startGame();
    setGameMode('online-host');
    setScreen('arena');
  };

  const handleBackToLobby = () => {
    if (gameMode === 'online-guest') {
      networkRef.current.latestMaze = null;
      networkRef.current.latestState = null;
      networkRef.current.setHandlers({ onMaze: null, onState: null });
      // If returning because host disconnected, reset room; if host returned everyone, stay in room
      if (!networkRef.current.hostConn || !networkRef.current.hostConn.open) {
        networkRef.current.disconnect();
        setRoomState(EMPTY_ROOM);
      } else {
        attachLobbyHandlers();
      }
    } else if (gameMode === 'online-host') {
      networkRef.current.latestMaze = null;
      networkRef.current.latestState = null;
      networkRef.current.setHandlers({ onGuestInput: null, onGuestLeft: null, onSyncRequest: null });
      attachLobbyHandlers();
    }
    setScreen('lobby');
  };

  if (screen === 'arena') {
    if (gameMode === 'local') {
      return (
        <Arena
          mode="local"
          players={localPlayers}
          matchConfig={localMatchConfig}
          onBackToLobby={() => setScreen('lobby')}
        />
      );
    }

    if (gameMode === 'ai-solo') {
      return (
        <Arena
          mode="ai-solo"
          players={aiBots}
          matchConfig={aiMatchConfig}
          onBackToLobby={() => setScreen('lobby')}
        />
      );
    }

    return (
      <Arena
        mode={gameMode}
        players={roomState.players}
        matchConfig={onlineMatchConfig}
        network={networkRef.current}
        localPlayerId={roomState.localId}
        localKeys={onlineProfile.keys}
        localMouseControl={Boolean(onlineProfile.mouseControl)}
        roomCode={roomState.roomCode}
        onBackToLobby={handleBackToLobby}
      />
    );
  }

  return (
    <Lobby
      lobbyTab={lobbyTab}
      setLobbyTab={setLobbyTab}
      players={localPlayers}
      setPlayers={setLocalPlayers}
      matchConfig={localMatchConfig}
      setMatchConfig={setLocalMatchConfig}
      onStartLocalGame={() => {
        setGameMode('local');
        setScreen('arena');
      }}
      onlineProfile={onlineProfile}
      setOnlineProfile={setOnlineProfile}
      onlineMatchConfig={onlineMatchConfig}
      onUpdateOnlineMatchConfig={handleUpdateOnlineMatchConfig}
      roomState={roomState}
      onCreateRoom={handleCreateRoom}
      onJoinRoom={handleJoinRoom}
      onLeaveRoom={handleLeaveRoom}
      onStartOnlineGame={handleStartOnlineGame}
      aiBots={aiBots}
      setAiBots={setAiBots}
      aiMatchConfig={aiMatchConfig}
      setAiMatchConfig={setAiMatchConfig}
      onStartAiSolo={() => {
        setGameMode('ai-solo');
        setScreen('arena');
      }}
    />
  );
}
