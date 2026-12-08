import { Button, Input } from 'antd';
import type { KeyboardEvent, Ref } from 'react';
import type { TextAreaRef } from 'antd/es/input/TextArea';

export function MessageComposer({ inputRef, value, busy = false, disabled = false, onChange, onSubmit }: {
  inputRef?: Ref<TextAreaRef>; value: string; busy?: boolean; disabled?: boolean; onChange: (value: string) => void; onSubmit: () => void;
}) {
  const blocked = busy || disabled;
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }
  return <form className="message-composer" onSubmit={event => { event.preventDefault(); if (!blocked) onSubmit(); }}>
    <label htmlFor="analysis-question" className="sr-only">输入问题</label>
    <Input.TextArea ref={inputRef} id="analysis-question" value={value} onChange={event => onChange(event.target.value)} onKeyDown={keyDown}
      autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} placeholder="例如，本月销售额是多少？" disabled={blocked} />
    <div className="composer-actions"><span>⌘ / Ctrl + Enter 发送</span>
      <Button type="primary" htmlType="submit" loading={busy} disabled={blocked || !value.trim()} aria-label="发送">发送 ↑</Button>
    </div>
  </form>;
}
