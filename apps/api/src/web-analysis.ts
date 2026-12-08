import express from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { OverviewReader } from './sales/overview.js';
import { isConversationId, isConversationRequestId, parseAnalysisResponse, parseConversationHistory, parseStopReceipt,
  V1_DEMO_ACTOR, type AnalysisResponse } from '@eaa/shared';

export type WebAnalysisOptions = { token: string; origin: string; v1Demo?: boolean; v1Daily?: boolean };
const demoCookie = 'eaa_v1_demo';

function localHttpOrigin(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Analysis requires a loopback HTTP origin');
  }
  return url;
}

export function readWebAnalysisOptions(env: NodeJS.ProcessEnv, agentBaseUrl: string): WebAnalysisOptions | undefined {
  const token = env.AGENT_WEB_RUN_TOKEN;
  if (!token) return undefined;
  if (Buffer.byteLength(token) < 32 || !/^[\x21-\x7e]+$/.test(token)) throw new Error('Invalid analysis service token');
  localHttpOrigin(agentBaseUrl);
  const v1Daily = env.ANALYSIS_V1_DAILY === '1';
  if (v1Daily && env.ANALYSIS_V1_DEMO === '1') throw new Error('V1 daily and acceptance must use separate profiles');
  return {
    token, origin: localHttpOrigin(env.ANALYSIS_WEB_ORIGIN ?? 'http://127.0.0.1:5173').origin,
    v1Demo: env.ANALYSIS_V1_DEMO === '1', v1Daily,
  };
}

export function registerWebAnalysis(app: express.Express, agentBaseUrl: string, options?: WebAnalysisOptions, readOverview?: OverviewReader) {
  if (options?.v1Daily) registerDailyConversation(app, localHttpOrigin(agentBaseUrl), options, readOverview);
  const endpoint = options && !options.v1Daily ? new URL('/internal/analysis/run', localHttpOrigin(agentBaseUrl)) : null;
  const session = options?.v1Demo ? randomBytes(32).toString('hex') : null;
  function fail(res: express.Response, status: number, code: string, message: string) {
    res.status(status).json({ status: 'error', runId: null, error: { code, message } } satisfies AnalysisResponse);
  }

  if (session) {
    app.post('/api/demo/session', (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (req.get('origin') !== options?.origin) {
        fail(res, 403, 'FORBIDDEN', '请从本机演示页面打开会话。');
        return;
      }
      res.cookie(demoCookie, session, { httpOnly: true, sameSite: 'strict', path: '/api/analysis' });
      res.status(204).end();
    });
  }

  app.post('/api/analysis', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!options || !endpoint) {
      fail(res, 503, 'ANALYSIS_DISABLED', '问答入口尚未启用。');
      return;
    }
    if (req.get('origin') !== options.origin) {
      fail(res, 403, 'FORBIDDEN', '请从本机问答页面提交。');
      return;
    }
    if (session) {
      const values = (req.get('cookie') ?? '').split(';').map(value => value.trim())
        .filter(value => value.startsWith(demoCookie + '='));
      const candidate = Buffer.from(values.length === 1 ? values[0]!.slice(demoCookie.length + 1) : '');
      if (candidate.length !== session.length || !timingSafeEqual(candidate, Buffer.from(session))) {
        fail(res, 403, 'DEMO_SESSION_REQUIRED', '演示会话已失效，请重新提交问题。');
        return;
      }
    }
    if (!req.is('application/json')) {
      fail(res, 415, 'INVALID_QUESTION', '请使用 JSON 提交问题。');
      return;
    }
    next();
  }, express.text({ type: 'application/json', limit: '8kb', inflate: false }), async (req, res) => {
    let body: unknown;
    try { body = JSON.parse(req.body); }
    catch { fail(res, 400, 'INVALID_QUESTION', '请输入有效的问题。'); return; }
    if (typeof body !== 'object' || body === null || Object.keys(body).length !== 1 ||
        !('question' in body) || typeof body.question !== 'string' ||
        !body.question.trim() || [...body.question.trim()].length > 1000) {
      fail(res, 400, 'INVALID_QUESTION', '请输入 1 到 1000 字符的问题。');
      return;
    }

    // The analysis deadline includes the Agent's 60-second Run and Worker cleanup.
    const deadline = AbortSignal.timeout(65_000);
    try {
      const upstream = await fetch(endpoint!, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', Authorization: `Bearer ${options!.token}`,
          ...(session ? { 'X-EAA-Demo-Actor': V1_DEMO_ACTOR } : {}),
        },
        body: req.body,
        redirect: 'error',
        signal: deadline,
      });
      const result = parseAnalysisResponse(await upstream.json());
      if (!result || (result.status === 'completed') !== (upstream.status === 200)) {
        fail(res, 502, 'ANALYSIS_FAILED', '问答服务未返回可验证的结果。');
        return;
      }
      res.status(upstream.status).json(result);
    } catch {
      if (deadline.aborted) {
        fail(res, 504, 'DEADLINE_EXCEEDED', '等待分析结果超时。');
      } else {
        fail(res, 502, 'ANALYSIS_FAILED', '问答服务暂不可用。');
      }
    }
  });
}

function registerDailyConversation(app: express.Express, agent: URL, options: WebAnalysisOptions, readOverview?: OverviewReader) {
  const path = '/api/v1/conversation';
  const cookie = 'eaa_v1_daily';
  const session = Buffer.from(randomBytes(32).toString('hex'));
  const fail = (res: express.Response, status: number, code: string, message: string) =>
    res.status(status).json({ status: 'error', runId: null, error: { code, message } } satisfies AnalysisResponse);

  app.post(path + '/session', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.get('origin') !== options.origin) {
      fail(res, 403, 'FORBIDDEN', '请从本机问答页面打开会话。');
      return;
    }
    res.cookie(cookie, session.toString(), { httpOnly: true, sameSite: 'strict', path });
    res.status(204).end();
  });

  const authorize: express.RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    const fetchSite = req.get('sec-fetch-site');
    if ((req.method === 'POST' || origin !== undefined) && origin !== options.origin ||
        fetchSite === 'cross-site' || fetchSite === 'same-site') {
      fail(res, 403, 'FORBIDDEN', '请从本机问答页面访问会话。');
      return;
    }
    const cookies = (req.get('cookie') ?? '').split(';').map(value => value.trim())
      .filter(value => value.startsWith(cookie + '='));
    const actual = Buffer.from(cookies.length === 1 ? cookies[0]!.slice(cookie.length + 1) : '');
    if (actual.length !== session.length || !timingSafeEqual(actual, session)) {
      fail(res, 403, 'DEMO_SESSION_REQUIRED', '日常会话已失效，请刷新后恢复。');
      return;
    }
    next();
  };

  async function relay(req: express.Request, res: express.Response, {
    suffix = '', requestId, conversationId, previousId,
  }: { suffix?: string; requestId?: string; conversationId?: string; previousId?: string } = {}) {
    const turns = requestId !== undefined;
    const post = req.method === 'POST';
    try {
      const upstream = await fetch(new URL('/internal/analysis/conversation' + suffix, agent), {
        method: req.method, redirect: 'error', signal: AbortSignal.timeout(turns ? 65_000 : 3000),
        headers: { Authorization: `Bearer ${options.token}`, 'X-EAA-Demo-Actor': V1_DEMO_ACTOR,
          ...(post ? { 'Content-Type': 'application/json' } : {}) },
        ...(post ? { body: req.body as string } : {}),
      });
      const body: unknown = await upstream.json();
      if (!turns && upstream.status === 200) {
        const history = parseConversationHistory(body);
        if (history && (!conversationId || history.conversationId === conversationId) &&
            (!previousId || history.conversationId !== previousId)) { res.json(history); return; }
      } else if (turns && upstream.status === 202 && body && typeof body === 'object' &&
                 'status' in body && body.status === 'pending' && 'requestId' in body && body.requestId === requestId) {
        res.status(202).json({ status: 'pending', requestId });
        return;
      } else {
        const response = parseAnalysisResponse(body);
        if (response && (response.status === 'completed') === (turns && upstream.status === 200) &&
            (upstream.status === 200 || upstream.status >= 400)) {
          res.status(upstream.status).json(response);
          return;
        }
      }
      fail(res, 502, 'CONVERSATION_UNAVAILABLE', '问答服务未返回可验证的会话结果。');
    } catch {
      fail(res, 503, 'CONVERSATION_UNAVAILABLE', '暂时无法连接会话服务，请刷新恢复。');
    }
  }

  app.get(path, authorize, (req, res) => relay(req, res));
  app.get(path + '/overview', authorize, async (req, res) => {
    if (req.method !== 'GET') {
      res.set('Allow', 'GET').sendStatus(405);
      return;
    }
    if (Object.keys(req.query).length) {
      fail(res, 400, 'INVALID_OVERVIEW_REQUEST', '经营概览使用固定的统计范围。');
      return;
    }
    if (!readOverview) {
      fail(res, 503, 'OVERVIEW_DISABLED', '经营概览数据源暂不可用。');
      return;
    }
    res.json(await readOverview());
  });
  app.get(path + '/:conversationId', authorize, (req, res) => {
    const { conversationId } = req.params;
    if (!isConversationId(conversationId)) {
      fail(res, 404, 'CONVERSATION_NOT_FOUND', '未找到该对话。');
      return;
    }
    return relay(req, res, { suffix: '/' + conversationId, conversationId });
  });
  const jsonBody = express.text({ type: 'application/json', limit: '8kb', inflate: false });
  app.post(path + '/new', authorize, jsonBody, async (req, res) => {
    let body;
    try { body = JSON.parse(req.body); } catch {}
    if (!body || Object.keys(body).length !== 1 || !isConversationId(body.conversationId)) {
      fail(res, 404, 'CONVERSATION_NOT_FOUND', '未找到该对话。');
      return;
    }
    await relay(req, res, { suffix: '/new', previousId: body.conversationId });
  });
  app.post(path + '/turns/:requestId/stop', authorize, async (req, res) => {
    const { requestId } = req.params;
    if (!isConversationRequestId(requestId)) {
      fail(res, 404, 'TURN_NOT_FOUND', '未找到要停止的分析。');
      return;
    }
    console.info(JSON.stringify({ event: 'analysis.stop.received', requestId }));
    try {
      const upstream = await fetch(new URL('/internal/analysis/conversation/turns/' + requestId + '/stop', agent), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { Authorization: `Bearer ${options.token}`, 'X-EAA-Demo-Actor': V1_DEMO_ACTOR },
      });
      const body: unknown = await upstream.json();
      const receipt = parseStopReceipt(body);
      if (receipt?.requestId === requestId && upstream.status === (receipt.status === 'stopping' ? 202 : 200)) {
        res.status(upstream.status).json(receipt);
        return;
      }
      const error = parseAnalysisResponse(body);
      if (error?.status === 'error' && upstream.status >= 400) {
        res.status(upstream.status).json(error);
        return;
      }
    } catch {
      // An acknowledgement may have been lost. The browser can still read the run state.
    }
    fail(res, 503, 'CONVERSATION_UNAVAILABLE', '暂时无法确认停止请求，请查看分析状态。');
  });
  app.post(path + '/turns', authorize, (req, res, next) => {
    if (!req.is('application/json')) {
      fail(res, 415, 'INVALID_QUESTION', '请使用 JSON 提交问题。');
      return;
    }
    next();
  }, jsonBody, async (req, res) => {
    let body;
    try { body = JSON.parse(req.body); } catch {}
    if (!body || Object.keys(body).length !== 3 || !isConversationRequestId(body.requestId) || !isConversationId(body.conversationId) ||
        typeof body.question !== 'string' || !body.question.trim() || [...body.question.trim()].length > 1000) {
      fail(res, 400, 'INVALID_QUESTION', '请输入 1 到 1000 字符的问题。');
      return;
    }
    await relay(req, res, { suffix: '/turns', requestId: body.requestId });
  });
}
