export const showRegionRankingExamples = import.meta.env.VITE_ANALYSIS_V1_DAILY === '1'
  && (import.meta.env.VITE_ANALYSIS_S03 ?? '1') === '1';

export const showQuarterExamples = import.meta.env.VITE_ANALYSIS_V1_DAILY === '1'
  && (import.meta.env.VITE_ANALYSIS_S05 ?? '1') === '1';

export const questionExamples = {
  sales: {
    title: '销售额与订单数',
    description: '支持本月、上月和有数据覆盖的指定月份。',
    questions: {
      currentMonth: '本月销售额是多少？',
      currentMonthCasual: '这个月卖了多少？',
      previousMonth: '上月有多少订单？',
      exactMonth: '2026年10月的销售额是多少，有多少订单？',
    },
  },
  comparison: {
    title: '销售额环比',
    description: '比较本月和上月同期的已支付销售额。',
    questions: {
      sameProgress: '本月销售额比上月增长多少？',
    },
  },
  ranking: {
    title: '区域销售排名',
    description: '查看本月的完整区域排名，包含并列最低。',
    questions: {
      lowestRegion: '本月哪个区域销售额最低？',
    },
  },
  quarter: {
    title: '华东季度销售分析',
    description: '先核实销售额是否下降，确认下降后再拆解。',
    questions: {
      eastChinaDecline: '分析华东地区本季度销售额下降的原因',
    },
  },
};
