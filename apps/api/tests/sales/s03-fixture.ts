import { fileURLToPath } from 'node:url';
import type { Prisma } from '@prisma/client';
import { createRegionRankingGateway } from '../../src/sales/gateway.js';
import { createBoundSalesRepository, type SalesQueryExecutor } from '../../src/sales/repository.js';

export const rankingQuestion = { periodIntent: { kind: 'current_month' } };

const cases = {
  accepted: [
    ['5', '西南', '235910.00'], ['3', '华北', '189204.00'], ['2', '华南', '272163.00'],
    ['4', '华中', '373998.00'], ['1', '华东', '485953.00'],
  ],
  ties: [
    ['5', '西南', '822228.00'], ['3', '华北', '315000.00'], ['2', '华南', '0.00'],
    ['4', '华中', '420000.00'], ['1', '华东', '0.00'],
  ],
  single: [
    ['5', '西南', '500000.00'], ['3', '华北', '302228.00'], ['2', '华南', '240000.00'],
    ['4', '华中', '335000.00'], ['1', '华东', '180000.00'],
  ],
  zero: [
    ['5', '西南', '0.00'], ['3', '华北', '0.00'], ['2', '华南', '0.00'],
    ['4', '华中', '0.00'], ['1', '华东', '0.00'],
  ],
  empty: [],
} as const;

export function mockRegionGateway(scenario: keyof typeof cases = 'ties') {
  const sample = cases[scenario];
  const queries: Prisma.Sql[] = [];
  const tx: SalesQueryExecutor = {
    async $queryRaw<T>(sql: Prisma.Sql) {
      queries.push(sql);
      if (sql.text.includes('set_config')) return [{ set_config: '5000ms' }] as T;
      if (sql.text.includes('current_setting')) return [{ isolation: 'repeatable read', readOnly: 'on' }] as T;
      if (sql.text.includes('LEFT JOIN sales_orders')) {
        return sample.map(([entityId, entityName, amount]) => ({
          window_key: 'current', entity_id: entityId, entity_code: null, entity_name: entityName, amount,
        })) as T;
      }
      if (sql.text.includes('LEFT JOIN sales_order_items')) {
        return sample.filter(([, , amount]) => amount !== '0.00').map(([id, , amount]) => ({
          window_key: 'current', order_id: id, paid_amount: amount, item_total: amount, item_count: '1',
        })) as T;
      }
      throw new Error('Unexpected query in S03 mock');
    },
    async $executeRaw() { throw new Error('The mock has no database connection'); },
  };
  return { rank: createRegionRankingGateway(createBoundSalesRepository(tx)), queries };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const scenario = process.argv[2];
  if (!scenario || !Object.hasOwn(cases, scenario)) throw new Error('Unknown mock scenario');
  const result = await mockRegionGateway(scenario as keyof typeof cases).rank(rankingQuestion);
  if (result.status !== 'ok') throw new Error('Mock ranking failed');
  process.stdout.write(JSON.stringify(result));
}
