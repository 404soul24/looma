import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MAX_CHAT_LENGTH, normalizeChatText } from '../shared/protocol';
import { cn } from '../lib/utils';
import { Icon } from './Icon';

export interface ChatMessage {
  id: string;
  senderIdentity: string;
  senderName: string;
  text: string;
  ts: number;
  own: boolean;
}

interface ChatDrawerProps {
  messages: ChatMessage[];
  disabled: boolean;
  /** Returns true when the message was accepted so the draft can be cleared. */
  onSend: (text: string) => boolean;
  onClose: () => void;
}

function formatTime(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Ephemeral in-room chat drawer. Messages live only in RoomSession state for
 * the lifetime of this room session; nothing is persisted or replayed.
 */
export function ChatDrawer({ messages, disabled, onSend, onClose }: ChatDrawerProps) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  const submit = () => {
    if (disabled) return;
    const text = normalizeChatText(draft);
    if (text === null) return;
    if (onSend(text)) setDraft('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && event.shiftKey) {
      // Single-line chat: Shift+Enter is intentionally ignored.
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  const canSend = !disabled && normalizeChatText(draft) !== null;

  return (
    <aside
      className={cn(
        'z-30 flex flex-col overflow-hidden rounded-[18px] border border-white/15 bg-[#11151D]/95 shadow-[0_24px_60px_rgba(0,0,0,0.55)] backdrop-blur-md',
        'absolute inset-2 lg:inset-auto lg:bottom-3.5 lg:right-3.5 lg:top-3.5 lg:w-[356px]',
        'max-lg:fixed max-lg:inset-x-3 max-lg:bottom-[92px] max-lg:top-[76px]',
      )}
      id="room-chat-drawer"
      data-testid="chat-drawer"
      aria-label="Room chat"
    >
      <header className="flex flex-none items-center gap-2.5 border-b border-white/[0.07] px-3.5 py-3">
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-[10px] bg-[#6366F1]/25 text-[#A5B4FC]">
          <Icon name="chat" size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-bold leading-tight tracking-tight text-zinc-100">Room chat</h2>
          <p className="mt-0.5 text-[10.5px] text-zinc-500">Ephemeral · clears when you leave</p>
        </div>
        <button
          type="button"
          className="flex h-7 w-7 flex-none items-center justify-center rounded-full border border-white/10 bg-[#12161E] text-zinc-400 transition-colors hover:bg-[#1A2029] hover:text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
          data-testid="chat-close-button"
          aria-label="Close chat"
          onClick={onClose}
        >
          <Icon name="close" size={14} />
        </button>
      </header>

      <div
        ref={listRef}
        className="log-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto bg-white/[0.012] px-3.5 py-3"
        data-testid="chat-messages"
        role="log"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <div
            className="m-auto flex max-w-[30ch] flex-col items-center gap-1 rounded-xl border border-dashed border-white/10 bg-black/20 px-5 py-6 text-center"
            data-testid="chat-empty"
          >
            <span className="mb-1 text-[#A5B4FC]">
              <Icon name="chat" size={22} />
            </span>
            <p className="text-[13px] font-bold text-zinc-200">No messages yet</p>
            <p className="text-[11.5px] leading-relaxed text-zinc-500">Say hello to everyone in the room.</p>
          </div>
        ) : (
          <>
            <span
              className="mx-auto flex-none rounded-full border border-white/[0.07] bg-white/[0.025] px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.12em] text-zinc-500"
              data-testid="chat-day-chip"
            >
              Today · {formatTime(messages[0]?.ts ?? Date.now())}
            </span>
            {messages.map((message) => (
              <div
                key={message.id}
                className={cn(
                  'flex max-w-[88%] flex-col gap-1',
                  message.own ? 'self-end items-end' : 'self-start items-start',
                )}
                data-testid="chat-message"
                data-chat-id={message.id}
                data-identity={message.senderIdentity}
                data-own={message.own ? 'true' : 'false'}
              >
                <div className="px-0.5 text-[10px] text-zinc-500" data-testid="chat-meta">
                  <span className={cn('font-bold', message.own ? 'text-[#C7D2FE]' : 'text-zinc-300')}>
                    {message.own ? 'You' : message.senderName}
                  </span>
                  <span> · </span>
                  <time dateTime={new Date(message.ts).toISOString()} className="tabular-nums">
                    {formatTime(message.ts)}
                  </time>
                </div>
                <div
                  className={cn(
                    'whitespace-pre-wrap break-words rounded-[4px_14px_14px_14px] border px-3 py-2 text-[13px] leading-snug',
                    message.own
                      ? 'rounded-[14px_4px_14px_14px] border-[#818CF8]/40 bg-[#6366F1]/30 text-[#EEF2FF]'
                      : 'border-white/10 bg-[#1A2029] text-zinc-200',
                  )}
                  data-testid="chat-bubble"
                >
                  {message.text}
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      <form
        className="flex flex-none items-center gap-2 border-t border-white/[0.07] bg-[#0E1219] p-2.5"
        onSubmit={handleSubmit}
      >
        <input
          ref={inputRef}
          type="text"
          name="chat-message"
          className="h-10 min-w-0 flex-1 rounded-[10px] border border-white/10 bg-[#0A0D12] px-3 text-[13px] text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-[#6366F1] focus:ring-2 focus:ring-[#6366F1]/30 disabled:opacity-50"
          data-testid="chat-input"
          aria-label="Message everyone"
          placeholder="Message everyone…"
          autoComplete="off"
          maxLength={MAX_CHAT_LENGTH}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
        />
        <button
          type="submit"
          className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] bg-[#6366F1] text-white transition-colors hover:bg-[#5558E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
          data-testid="chat-send"
          aria-label="Send message"
          disabled={!canSend}
        >
          <Icon name="send" size={17} />
        </button>
      </form>
    </aside>
  );
}
