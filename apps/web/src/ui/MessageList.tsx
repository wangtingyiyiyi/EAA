import { useLayoutEffect, useRef } from 'react';
import { Icon } from './Icon';
import { ExecutionTimeline, type ExecutionEvent } from './ExecutionTimeline';

export type ConversationMessage = {
  id: string; role: 'user' | 'assistant'; content: string; tone?: 'default' | 'error' | 'waiting'; resultId?: string;
  events?: ExecutionEvent[];
  onStop?: () => void;
  stopping?: boolean;
};

export function MessageList({ messages, selectedResultId, onSelectResult, eventSummaryLabel }: {
  messages: ConversationMessage[]; selectedResultId?: string | null; onSelectResult: (id: string) => void;
  eventSummaryLabel?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const lastId = messages.at(-1)?.id;
  useLayoutEffect(() => {
    const scroll = list.current?.parentElement;
    if (!scroll) return;
    // Restoration can open the result pane just after messages mount.
    let atEnd = true;
    const track = () => { atEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 2; };
    const follow = () => { if (atEnd) scroll.scrollTop = scroll.scrollHeight; };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(scroll);
    scroll.addEventListener('scroll', track);
    return () => {
      observer.disconnect();
      scroll.removeEventListener('scroll', track);
    };
  }, [lastId]);

  return <div ref={list} className="message-list" role="log" aria-label="问答记录" aria-live="polite">
    {messages.map(message => <article className={`message message--${message.role}`} key={message.id}>
      <div className="message-avatar" aria-hidden="true">{message.role === 'user' ? '你' : <Icon name="star" size={20} />}</div>
      <div className="message-body">
        <span className="message-author">{message.role === 'user' ? '你' : '分析助手'}</span>
        <p role={message.tone === 'error' ? 'alert' : undefined}
          className={message.tone ? `message-copy message-copy--${message.tone}` : 'message-copy'}>{message.content}</p>
        {message.events && <ExecutionTimeline events={message.events} summaryLabel={eventSummaryLabel}
          expanded={message.tone === 'waiting'} />}
        {message.onStop && <button type="button" className="conversation-action stop-action" onClick={message.onStop}
          disabled={message.stopping}>停止分析</button>}
        {message.resultId && <button type="button" className="result-link"
          aria-pressed={message.resultId === selectedResultId} onClick={() => onSelectResult(message.resultId!)}>查看关联分析结果 <Icon name="arrow" size={16} /></button>}
      </div>
    </article>)}
  </div>;
}
