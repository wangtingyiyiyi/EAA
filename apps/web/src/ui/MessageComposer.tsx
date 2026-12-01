import { Button, Input } from 'antd';
import type { KeyboardEvent } from 'react';

export function MessageComposer({ value, busy = false, onChange, onSubmit }: {
  value: string; busy?: boolean; onChange: (value: string) => void; onSubmit: () => void;
}) {
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onSubmit();
    }
  }
  return <div className="message-composer">
    <label htmlFor="analysis-question" className="sr-only">输入经营分析问题</label>
    <Input.TextArea id="analysis-question" value={value} onChange={event => onChange(event.target.value)} onKeyDown={keyDown}
      autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} placeholder="输入任何经营分析问题…" disabled={busy} />
    <div className="composer-actions"><span>⌘ / Ctrl + Enter 发送</span>
      <Button type="primary" onClick={onSubmit} loading={busy} disabled={!value.trim()} aria-label="发送问题">发送 ↑</Button>
    </div>
  </div>;
}
