import express from 'express';
import { parseAnalysisResponse, type AnalysisResponse } from '@eaa/shared';

export type WebAnalysisOptions = { token: string; origin: string };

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
  return { token, origin: localHttpOrigin(env.ANALYSIS_WEB_ORIGIN ?? 'http://127.0.0.1:5173').origin };
}

export function registerWebAnalysis(app: express.Express, agentBaseUrl: string, options?: WebAnalysisOptions) {
  const endpoint = options ? new URL('/internal/analysis/run', localHttpOrigin(agentBaseUrl)) : null;
  function fail(res: express.Response, status: number, code: string, message: string) {
    res.status(status).json({ status: 'error', runId: null, error: { code, message } } satisfies AnalysisResponse);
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
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options!.token}` },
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
