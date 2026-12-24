import { useCallback, useState } from 'react';
import type { JoinGrant } from '../shared/protocol';
import { Lobby } from './components/Lobby';
import { RoomSession } from './components/RoomSession';

export default function App() {
  const [grant, setGrant] = useState<JoinGrant | null>(null);

  const handleJoined = useCallback((next: JoinGrant) => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', next.room);
    url.searchParams.set('name', next.name);
    window.history.replaceState(null, '', url);
    setGrant(next);
  }, []);

  const handleLeave = useCallback(() => {
    setGrant(null);
  }, []);

  if (grant) {
    return <RoomSession key={grant.identity} grant={grant} onLeave={handleLeave} />;
  }
  return <Lobby onJoined={handleJoined} />;
}
