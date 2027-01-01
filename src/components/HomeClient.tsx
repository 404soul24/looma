'use client';

import { useCallback, useState } from 'react';
import { Lobby } from './Lobby';
import { RoomSession } from './RoomSession';
import type { DeviceSelection } from '../lib/media-preferences';
import type { JoinGrant } from '../shared/protocol';

interface HomeClientProps {
  initialRoom: string;
  initialName: string;
}

export function HomeClient({ initialRoom, initialName }: HomeClientProps) {
  const [grant, setGrant] = useState<JoinGrant | null>(null);
  const [deviceSelection, setDeviceSelection] = useState<DeviceSelection>({});

  const handleJoined = useCallback((next: JoinGrant, selection: DeviceSelection) => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', next.room);
    url.searchParams.set('name', next.name);
    window.history.replaceState(null, '', url);
    setDeviceSelection(selection);
    setGrant(next);
  }, []);

  const handleLeave = useCallback(() => {
    setGrant(null);
  }, []);

  if (grant) {
    return (
      <RoomSession
        key={grant.identity}
        grant={grant}
        initialDevices={deviceSelection}
        onLeave={handleLeave}
      />
    );
  }
  return (
    <Lobby
      onJoined={handleJoined}
      initialRoom={initialRoom}
      initialName={initialName}
      initialSelection={deviceSelection}
      onSelectionChange={setDeviceSelection}
    />
  );
}
