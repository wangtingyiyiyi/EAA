import { useEffect, useRef, useState } from 'react';
import {
  isConversationRequestId, parseAnalysisResponse, parseConversationHistory, parseStopReceipt,
  type ConversationHistory,
} from '@eaa/shared';

const endpoint = '/api/v1/conversation';
const pendingKey = 'eaa-v1-daily-pending';
const stopClickKey = 'eaa-v1-stop-click';
type Submission = { requestId: string; question: string };
type Work = Submission & { deliver: boolean };
type StopClick = { requestId: string; runId: string; clickedAt: string };

function readStopClick(): StopClick | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(stopClickKey) ?? 'null');
    if (value && isConversationRequestId(value.requestId) && typeof value.runId === 'string' &&
        typeof value.clickedAt === 'string' && Number.isFinite(Date.parse(value.clickedAt))) {
      return { requestId: value.requestId, runId: value.runId, clickedAt: value.clickedAt };
    }
  } catch {
    // Storage may be unavailable or contain an invalid entry.
  }
  return null;
}

function remember(value: Submission | null) {
  try {
    if (value) sessionStorage.setItem(pendingKey, JSON.stringify(value));
    else sessionStorage.removeItem(pendingKey);
  } catch {
    // The server still restores submissions it has received when browser storage is unavailable.
  }
}

function remembered(): Submission | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null');
    if (value && isConversationRequestId(value.requestId) && typeof value.question === 'string' &&
        value.question.trim() && [...value.question].length <= 1000) {
      return { requestId: value.requestId, question: value.question };
    }
  } catch {
    // This data is only for recovering a request from the current tab.
  }
  return null;
}

async function history(signal: AbortSignal): Promise<ConversationHistory> {
  const response = await fetch(endpoint, { signal, cache: 'no-store' });
  const body = response.ok && parseConversationHistory(await response.json());
  if (!body) throw new Error('Conversation unavailable');
  return body;
}

export function useDailyConversation(enabled: boolean) {
  const [current, setCurrent] = useState<ConversationHistory>({ turns: [] });
  const [loaded, setLoaded] = useState(false);
  const [work, setWork] = useState<Work | null>(null);
  const [notice, setNotice] = useState('');
  const [needsRecovery, setNeedsRecovery] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [lastStopClick, setLastStopClick] = useState(readStopClick);
  const active = useRef(false);
  const stopInFlight = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const signal = controller.signal;
    async function restore() {
      try {
        const session = await fetch(endpoint + '/session', { method: 'POST', signal });
        if (session.status !== 204) throw new Error('Conversation session unavailable');
        const conversation = await history(signal);
        if (signal.aborted) return;
        setCurrent(conversation);
        const saved = remembered();
        const savedTurn = saved && conversation.turns.find(turn => turn.requestId === saved.requestId);
        const pendingTurn = conversation.turns.find(turn => turn.response === null);
        if (savedTurn?.response) remember(null);
        if (saved && !savedTurn) {
          active.current = true;
          setWork({ ...saved, deliver: true });
        } else if (pendingTurn) {
          active.current = true;
          setWork({ requestId: pendingTurn.requestId, question: pendingTurn.question, deliver: false });
        }
        setLoaded(true);
      } catch {
        if (!signal.aborted) setNotice('暂时无法恢复当前会话，请刷新页面重试。');
      }
    }
    void restore();
    return () => controller.abort();
  }, [enabled]);

  useEffect(() => {
    if (!work) return;
    const target = work;
    const controller = new AbortController();
    const signal = controller.signal;
    async function follow() {
      let terminalRejection = '';
      let deliveryDone = !target.deliver;
      async function deliver() {
        try {
          const response = await fetch(endpoint + '/turns', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
            body: JSON.stringify({ requestId: target.requestId, question: target.question }),
          });
          if ([400, 409, 415].includes(response.status)) {
            const parsed = parseAnalysisResponse(await response.json());
            if (parsed?.status === 'error') terminalRejection = parsed.error.message;
          }
        } catch {
          // The request may still have been accepted. Resolve it by its original ID.
        } finally {
          deliveryDone = true;
        }
      }
      if (target.deliver) void deliver();
      try {
        while (!signal.aborted) {
          const conversation = await history(signal);
          if (signal.aborted) return;
          setCurrent(conversation);
          const turn = conversation.turns.find(item => item.requestId === target.requestId);
          if (turn?.response) {
            remember(null);
            return;
          }
          if (!turn && deliveryDone) {
            setNotice(terminalRejection || '暂时无法确认提交结果，请刷新以恢复原请求。');
            if (terminalRejection) remember(null);
            else setNeedsRecovery(true);
            return;
          }
          await new Promise(resolve => window.setTimeout(resolve, 350));
        }
      } catch {
        if (!signal.aborted) {
          setNeedsRecovery(true);
          setNotice('暂时无法读取分析进度，请刷新以恢复原请求。');
        }
      } finally {
        if (!signal.aborted) {
          active.current = false;
          setStoppingId(previous => previous === target.requestId ? null : previous);
          setWork(null);
        }
      }
    }
    void follow();
    return () => controller.abort();
  }, [work]);

  function submit(question: string): boolean {
    if (!loaded || needsRecovery || active.current || current.turns.some(turn => turn.response === null)) return false;
    const submission = { requestId: crypto.randomUUID(), question };
    active.current = true;
    remember(submission);
    setNotice('');
    setWork({ ...submission, deliver: true });
    return true;
  }

  const pendingTurn = current.turns.find(turn => turn.response === null);
  const pending = work?.question ?? pendingTurn?.question ?? null;
  const execution = pendingTurn?.execution;
  const pendingId = pendingTurn?.requestId;
  const stopping = execution?.state === 'stopping' || (pendingId !== undefined && stoppingId === pendingId);
  async function stop() {
    if (!pendingId || !execution) return;
    const click = { requestId: pendingId, runId: execution.runId, clickedAt: new Date().toISOString() };
    setLastStopClick(click);
    console.info('analysis.stop.clicked', click);
    try {
      sessionStorage.setItem(stopClickKey, JSON.stringify(click));
    } catch {
      // The in-page and console entries still record this click.
    }
    if (stopping || stopInFlight.current) return;
    stopInFlight.current = pendingId;
    setStoppingId(pendingId);
    try {
      const response = await fetch(endpoint + '/turns/' + pendingId + '/stop', { method: 'POST' });
      const receipt = parseStopReceipt(await response.json());
      if (!response.ok || receipt?.requestId !== pendingId) throw new Error('Stop acknowledgement unavailable');
    } catch {
      setStoppingId(previous => previous === pendingId ? null : previous);
      setNotice('暂时无法确认停止请求，请查看分析状态。');
    } finally {
      stopInFlight.current = null;
    }
  }
  const latestRunId = current.turns.reduce<string | null>((latest, turn) =>
    turn.response?.status === 'completed' ? turn.response.runId : latest, null);
  const stopClick = lastStopClick && current.turns.some(turn =>
    turn.requestId === lastStopClick.requestId &&
    (turn.execution?.runId ?? turn.response?.runId) === lastStopClick.runId) ? lastStopClick : null;
  return { turns: current.turns, loaded, pending, execution, stopping, stop, stopClick, notice, needsRecovery, latestRunId, submit };
}
