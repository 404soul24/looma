import { useRef, useState, type FormEvent } from 'react';
import { validateJoinInput, type JoinGrant } from '../../shared/protocol';
import { JoinRequestError, requestJoinGrant } from '../lib/api';
import { BrandMark, Icon } from './Icon';

interface LobbyProps {
  onJoined: (grant: JoinGrant) => void;
}

type FieldName = 'room' | 'name';

export function Lobby({ onJoined }: LobbyProps) {
  const [room, setRoom] = useState(() => (new URLSearchParams(window.location.search).get('room') ?? '').toLowerCase());
  const [name, setName] = useState(() => new URLSearchParams(window.location.search).get('name') ?? '');
  const [error, setError] = useState<{ message: string; field?: FieldName } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const roomRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  function focusField(field?: FieldName) {
    if (field === 'room') roomRef.current?.focus();
    else if (field === 'name') nameRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const candidate = { room: room.trim(), name: name.trim() };
    const validation = validateJoinInput(candidate);
    if (!validation.ok) {
      setError({ message: validation.error, field: validation.field });
      focusField(validation.field);
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const grant = await requestJoinGrant(validation.value);
      onJoined(grant);
    } catch (err) {
      const message = err instanceof JoinRequestError ? err.message : 'Something went wrong while joining. Try again.';
      const field = err instanceof JoinRequestError ? err.field : undefined;
      setError({ message, field });
      setSubmitting(false);
      focusField(field);
    }
  }

  return (
    <div className="lobby">
      <section className="lobby-intro" aria-label="About Looma">
        <svg className="intro-arcs" viewBox="0 0 420 420" fill="none" aria-hidden="true">
          <circle cx="300" cy="120" r="150" stroke="currentColor" strokeWidth="1" />
          <circle cx="300" cy="120" r="104" stroke="currentColor" strokeWidth="1" />
          <circle cx="300" cy="120" r="58" stroke="var(--accent)" strokeWidth="1.5" />
        </svg>

        <header className="brand brand--ink">
          <BrandMark size={32} />
          <span className="brand-name">Looma</span>
        </header>

        <div className="intro-copy">
          <p className="eyebrow">Open-source video rooms</p>
          <h1 className="hero">
            See each other,
            <br />
            <em>clearly.</em>
          </h1>
          <p className="lede">
            A quiet, self-hosted room for real conversation. Open a link, let in your camera and microphone,
            and you are already in the room.
          </p>
        </div>

        <footer className="intro-meta" aria-label="How it works">
          <span>LiveKit SFU</span>
          <span>WebRTC media</span>
          <span>Self-hosted</span>
        </footer>
      </section>

      <section className="lobby-panel" aria-label="Join a room">
        <div className="panel-inner">
          <p className="panel-kicker">Room access</p>
          <h2 className="panel-title">Join a room</h2>

          <form className="join-form" onSubmit={handleSubmit} noValidate>
            <div className={`field ${error?.field === 'room' ? 'has-error' : ''}`}>
              <label htmlFor="room-code">Room code</label>
              <input
                ref={roomRef}
                id="room-code"
                name="room"
                data-testid="lobby-room"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="e.g. looma-demo"
                value={room}
                onChange={(event) => setRoom(event.target.value.toLowerCase())}
                aria-invalid={error?.field === 'room' ? true : undefined}
                aria-describedby={error?.field === 'room' ? 'lobby-error' : 'room-hint'}
              />
              <p className="field-hint" id="room-hint">
                Lowercase letters, numbers and hyphens.
              </p>
            </div>

            <div className={`field ${error?.field === 'name' ? 'has-error' : ''}`}>
              <label htmlFor="display-name">Your name</label>
              <input
                ref={nameRef}
                id="display-name"
                name="name"
                data-testid="lobby-name"
                type="text"
                autoComplete="given-name"
                placeholder="e.g. Maya"
                value={name}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={error?.field === 'name' ? true : undefined}
                aria-describedby={error?.field === 'name' ? 'lobby-error' : undefined}
              />
            </div>

            {error ? (
              <p className="form-error" id="lobby-error" role="alert" data-testid="lobby-error">
                <Icon name="alert" size={18} />
                <span>{error.message}</span>
              </p>
            ) : (
              <p className="form-error form-error--placeholder" aria-hidden="true">
                <Icon name="alert" size={18} />
                <span>&nbsp;</span>
              </p>
            )}

            <button type="submit" className="join-button" data-testid="lobby-join" disabled={submitting}>
              <span>{submitting ? 'Opening room…' : 'Join room'}</span>
              <span className="join-button-icon" aria-hidden="true">
                <Icon name="arrowRight" size={20} />
              </span>
            </button>
          </form>

          <p className="panel-foot">
            Up to two people per room. No account, no download. Your camera and microphone are only requested
            once you join.
          </p>
        </div>
      </section>
    </div>
  );
}
