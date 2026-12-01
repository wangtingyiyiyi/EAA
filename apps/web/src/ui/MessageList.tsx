export type ConversationMessage = {
  id: string; role: 'user' | 'assistant'; content: string; tone?: 'default' | 'error' | 'waiting'; resultId?: string;
};

export function MessageList({ messages, selectedResultId, onSelectResult }: {
  messages: ConversationMessage[]; selectedResultId?: string | null; onSelectResult: (id: string) => void;
}) {
  return <div className="message-list" role="log" aria-label="问答记录" aria-live="polite">
    {messages.map(message => <article className={`message message--${message.role}`} key={message.id}>
      <div className="message-avatar" aria-hidden="true">{message.role === 'user' ? '你' : 'AI'}</div>
      <div className="message-body">
        <span className="message-author">{message.role === 'user' ? '你' : '分析助手'}</span>
        <p role={message.tone === 'error' ? 'alert' : undefined}
          className={message.tone ? `message-copy message-copy--${message.tone}` : 'message-copy'}>{message.content}</p>
        {message.resultId && <button type="button" className={message.resultId === selectedResultId ? 'result-link result-link--active' : 'result-link'}
          onClick={() => onSelectResult(message.resultId!)}>查看关联分析结果 <span aria-hidden="true">→</span></button>}
      </div>
    </article>)}
  </div>;
}
