import { useEffect, useRef, useState } from 'react';
import {
  isConversationId, isConversationRequestId, parseAnalysisResponse, parseConversationHistory, parseStopReceipt,
  type ConversationHistory, type ConversationTurn,
} from '@eaa/shared';

const endpoint = '/api/v1/conversation';
const pendingKey = 'eaa-v1-daily-pending';
const stopClickKey = 'eaa-v1-stop-click';
const restoreSkeletonDelayMs = 250;
type Submission = { conversationId: string; requestId: string; question: string };
type Work = Submission & { deliver: boolean };
type StopClick = { requestId: string; runId: string; clickedAt: string };
type RestoreState = 'loading' | 'slow' | 'ready' | 'failed';
const emptyTurns: ConversationTurn[] = [];

export function readStopClick(): StopClick | null {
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
    if (value && isConversationId(value.conversationId) && isConversationRequestId(value.requestId) &&
        typeof value.question === 'string' &&
        value.question.trim() && [...value.question].length <= 1000) {
      return { conversationId: value.conversationId, requestId: value.requestId, question: value.question };
    }
  } catch {
    // This data is only for recovering a request from the current tab.
  }
  return null;
}

async function history(signal: AbortSignal, conversationId?: string): Promise<ConversationHistory | null> {
  const url = conversationId ? endpoint + '/' + conversationId : endpoint;
  const read = () => fetch(url, { signal, cache: 'no-store' });
  let response = await read();
  if (response.status === 403) {
    const rejection = parseAnalysisResponse(await response.json());
    if (rejection?.status === 'error' && rejection.error.code === 'DEMO_SESSION_REQUIRED') {
      const session = await fetch(endpoint + '/session', { method: 'POST', signal });
      if (session.status !== 204) throw new Error('Conversation session unavailable');
      response = await read();
    }
  }
  if (response.status === 404) return null;
  const body = response.ok && parseConversationHistory(await response.json());
  if (!body) throw new Error('Conversation unavailable');
  return body;
}

export function useDailyConversation(enabled: boolean, requestedConversationId?: string) {
  const [current, setCurrent] = useState<ConversationHistory | null>(null);
  const [restoreState, setRestoreState] = useState<RestoreState>('loading');
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [work, setWork] = useState<Work | null>(null);
  const [notice, setNotice] = useState('');
  const [needsRecovery, setNeedsRecovery] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const active = useRef(false);
  const startInFlight = useRef(false);
  const stopInFlight = useRef<string | null>(null);
  const loaded = restoreState === 'ready';

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const skeletonTimer = window.setTimeout(() => setRestoreState('slow'), restoreSkeletonDelayMs);
    async function restore() {
      try {
        const conversation = await history(signal, requestedConversationId);
        if (signal.aborted) return;
        if (!conversation) {
          setNotice('未找到该对话。');
          setRestoreState('ready');
          return;
        }
        if (!requestedConversationId) {
          const url = new URL(window.location.href);
          url.pathname = '/chat/' + conversation.conversationId;
          window.history.replaceState(window.history.state, '', url);
        }
        setCurrent(conversation);
        if (!conversation.isCurrent) {
          setRestoreState('ready');
          return;
        }
        const local = remembered();
        const saved = local?.conversationId === conversation.conversationId ? local : null;
        const savedTurn = saved && conversation.turns.find(turn => turn.requestId === saved.requestId);
        const pendingTurn = conversation.turns.find(turn => turn.response === null);
        if (savedTurn?.response) remember(null);
        if (saved && !savedTurn) {
          active.current = true;
          setWork({ ...saved, deliver: true });
        } else if (pendingTurn) {
          active.current = true;
          setWork({ conversationId: conversation.conversationId, requestId: pendingTurn.requestId,
            question: pendingTurn.question, deliver: false });
        }
        setRestoreState('ready');
      } catch {
        if (!signal.aborted) {
          setNotice('暂时无法恢复当前会话。');
          setRestoreState('failed');
        }
      } finally {
        window.clearTimeout(skeletonTimer);
      }
    }
    void restore();
    function revalidateRestoredPage(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener('pageshow', revalidateRestoredPage);
    return () => {
      controller.abort();
      window.clearTimeout(skeletonTimer);
      window.removeEventListener('pageshow', revalidateRestoredPage);
    };
  }, [enabled, requestedConversationId, restoreAttempt]);

  function retryRestore() {
    if (restoreState !== 'failed') return;
    setNotice('');
    setRestoreState('loading');
    setRestoreAttempt(attempt => attempt + 1);
  }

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
            body: JSON.stringify({ conversationId: target.conversationId, requestId: target.requestId, question: target.question }),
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
          // Only a read dispatched after delivery settles can confirm the turn is absent.
          const settledBeforeRead = deliveryDone;
          const conversation = await history(signal, target.conversationId);
          if (signal.aborted) return;
          if (!conversation) throw new Error('Conversation unavailable');
          setCurrent(conversation);
          const turn = conversation.turns.find(item => item.requestId === target.requestId);
          if (turn?.response) {
            remember(null);
            return;
          }
          if (!turn && settledBeforeRead) {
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
    if (!loaded || !current?.isCurrent || needsRecovery || active.current || startInFlight.current ||
        current.turns.some(turn => turn.response === null)) return false;
    const submission = { conversationId: current.conversationId, requestId: crypto.randomUUID(), question };
    active.current = true;
    remember(submission);
    setNotice('');
    setWork({ ...submission, deliver: true });
    return true;
  }

  async function startNew() {
    if (!current?.canStartNew || needsRecovery || active.current || startInFlight.current) return;
    startInFlight.current = true;
    setCreating(true);
    setNotice('');
    try {
      const response = await fetch(endpoint + '/new', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: current.conversationId }),
      });
      const body: unknown = await response.json();
      const next = response.ok ? parseConversationHistory(body) : null;
      if (next) {
        remember(null);
        window.location.assign('/chat/' + next.conversationId);
        return;
      }
      const failure = parseAnalysisResponse(body);
      setNotice(failure?.status === 'error' ? failure.error.message : '暂时无法新建对话，请稍后再试。');
      if (failure?.status === 'error' && failure.error.code === 'CONVERSATION_READ_ONLY') {
        setCurrent({ ...current, isCurrent: false, canStartNew: false });
      }
    } catch {
      setNotice('暂时无法确认是否已新建对话，请重试或返回当前对话。');
    } finally {
      startInFlight.current = false;
      setCreating(false);
    }
  }

  const turns = current?.turns ?? emptyTurns;
  const pendingTurn = turns.find(turn => turn.response === null);
  const pending = work?.question ?? pendingTurn?.question ?? null;
  const execution = pendingTurn?.execution;
  const pendingId = pendingTurn?.requestId;
  const stopping = execution?.state === 'stopping' || (pendingId !== undefined && stoppingId === pendingId);
  async function stop() {
    if (!pendingId || !execution) return;
    const click = { requestId: pendingId, runId: execution.runId, clickedAt: new Date().toISOString() };
    console.info('analysis.stop.clicked', click);
    try {
      sessionStorage.setItem(stopClickKey, JSON.stringify(click));
    } catch {
      // The console entry still records this click.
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
  const latestRunId = turns.reduce<string | null>((latest, turn) =>
    turn.response?.status === 'completed' ? turn.response.runId : latest, null);
  return { turns, loaded, pending, execution, stopping, stop, notice, needsRecovery, latestRunId, submit, startNew, creating,
    restoreState, retryRestore,
    isCurrent: current?.isCurrent ?? false, readOnly: current?.isCurrent === false, canStartNew: current?.canStartNew ?? false };
}
