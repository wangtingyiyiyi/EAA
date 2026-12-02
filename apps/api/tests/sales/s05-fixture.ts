import { fileURLToPath } from 'node:url';
import type { Prisma } from '@prisma/client';
import { createEastChinaSalesGateway } from '../../src/sales/gateway.js';
import { createBoundSalesRepository, type SalesQueryExecutor } from '../../src/sales/repository.js';

export type QuarterScenario = 'increased' | 'customer' | 'product' | 'unchanged' | 'no-orders' | 'error';

const cases = {
  increased: { current: [[98711000, 185]], baseline: [[92019500, 176]] },
  customer: { current: [[18000000, 18], [42000000, 42]], baseline: [[46000000, 46], [54000000, 54]] },
  product: { current: [[20000000, 50], [40000000, 50]], baseline: [[50000000, 50], [50000000, 50]] },
  unchanged: { current: [[10000000, 10]], baseline: [[10000000, 11]] },
  'no-orders': { current: [], baseline: [] },
  error: { current: [], baseline: [] },
} satisfies Record<QuarterScenario, { current: number[][]; baseline: number[][] }>;

const money = (cents: number) => (cents / 100).toFixed(2);

export function mockQuarterGateway(scenario: QuarterScenario) {
  const sample = cases[scenario];
  const queries: Prisma.Sql[] = [];
  const tx: SalesQueryExecutor = {
    async $queryRaw<T>(sql: Prisma.Sql) {
      queries.push(sql);
      if (sql.text.includes('set_config')) return [] as T;
      if (sql.text.includes('current_setting')) return [{ isolation: 'repeatable read', readOnly: 'on' }] as T;
      if (scenario === 'error') throw new Error('The mock data source is unavailable');
      const windows = ['current', 'baseline'] as const;
      if (sql.text.includes('LEFT JOIN sales_order_items')) {
        return windows.flatMap(window => sample[window].flatMap(([cents, count], group) => {
          const perOrder = Math.floor(cents! / count!);
          return Array.from({ length: count! }, (_, i) => {
            const amount = money(perOrder + Number(i < cents! % count!));
            return { window_key: window, order_id: String(group * 1000 + i + 1),
              paid_amount: amount, item_total: amount, item_count: '1' };
          });
        })) as T;
      }
      const entityType = sql.text.includes('JOIN products') ? '商品' : sql.text.includes('JOIN customers') ? '客户' : null;
      if (!entityType) throw new Error('Unexpected query in S05 fixture');
      return windows.flatMap(window => sample[window].map(([cents], i) => ({
        window_key: window, entity_id: String(i + 1), entity_code: null, entity_name: `演示${entityType}${i + 1}`,
        amount: money(cents!),
      }))) as T;
    },
    async $executeRaw() { throw new Error('The mock has no database connection'); },
  };
  let id = 0;
  const gateway = createEastChinaSalesGateway({
    ...createBoundSalesRepository(tx),
    async findEastChinaRegionId() { return '27'; },
  }, () => `3d2fdbe6-62ab-421c-bce7-${String(++id).padStart(12, '0')}`);
  return { ...gateway, queries };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const scenario = process.argv[2];
  if (!scenario || !Object.hasOwn(cases, scenario)) throw new Error('Unknown S05 fixture');
  const gateway = mockQuarterGateway(scenario as QuarterScenario);
  const comparison = await gateway.compare({});
  const breakdown = scenario === 'customer' || scenario === 'product' ? await gateway.breakdown({ dimension: scenario }) : null;
  process.stdout.write(JSON.stringify({ comparison, breakdown }));
}
