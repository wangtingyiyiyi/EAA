import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAnalysisBlock } from './analysisBlocks.js';

test('accepts a supported block with complete fields', () => {
  const block = validateAnalysisBlock({ id: 'metric-1', type: 'metric', sourceLabel: 'validated response',
    items: [{ label: '订单数', value: '369', unit: '笔' }] });
  assert.equal(block?.type, 'metric');
});

test('rejects unknown blocks without interpreting their payload', () => {
  assert.equal(validateAnalysisBlock({ id: 'custom-1', type: 'arbitrary-html', html: '<script />' }), null);
});

test('rejects malformed chart values instead of filling missing data', () => {
  assert.equal(validateAnalysisBlock({ id: 'chart-1', type: 'chart', title: '趋势', sourceLabel: 'sample',
    points: [{ label: '10 月', value: Number.NaN }] }), null);
});
