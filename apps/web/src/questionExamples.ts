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
      previousMonthCasual: '上个月卖了多少？',
    },
    planned: [
      '到今天为止卖了多少？不算今天呢？',
      '平均一单多少钱？客单价涨了没？',
      '华东这个月卖了多少？（指标+区域组合）',
      '今年到现在累计卖了多少？',
      '哪个月是今年卖得最好的？',
    ],
  },
  comparison: {
    title: '销售额环比',
    description: '比较本月和上月同期的已支付销售额。',
    questions: {
      sameProgress: '本月销售额比上月增长多少？',
      sameProgressCasual: '这个月跟上个月比，怎么样？',
    },
    planned: [
      '涨了多少？百分比多少？',
      '为什么这个月比上个月少了？',
      '上上个月呢？再往前呢？（多期）',
      '跟去年同期比呢？',
      '是哪个区域/品类拖累了增速？',
    ],
  },
  ranking: {
    title: '区域销售排名',
    description: '查看本月的完整区域排名，包含并列最低。',
    questions: {
      lowestRegion: '本月哪个区域销售额最低？',
    },
    planned: [
      '各区域帮我排个名。',
      '哪个区域卖得最好？最差的是哪个？',
      '华东排第几？',
      '哪个区域增长最快？',
      '华北怎么老是垫底？问题出在哪？（要归因）',
      '五个区加起来是不是对得上总数？',
    ],
  },
  quarter: {
    title: '华东季度销售分析',
    description: '先核实销售额是否下降，确认下降后再拆解。',
    questions: {
      eastChinaDecline: '分析华东地区本季度销售额下降的原因',
    },
    planned: [
      '华东这个季度怎么样？比上个季度呢？',
      '怎么下降的？是什么原因？',
      '是哪些客户、哪些产品拖后腿了？',
      '那华中/华南也帮我分析一下呗？',
      '照这个趋势，这个季度目标能完成吗？',
    ],
  },
};

export const otherQuestionTopics = [
  {
    title: '时间',
    questions: [
      '今年 vs 去年，到底好还是差？',
      '帮我拉一下近半年的销售趋势。',
      '下个月大概能做多少？（预测）',
      '去年全年是多少？',
    ],
  },
  {
    title: '品类 / 产品',
    questions: [
      '哪个品类卖得最好？哪个最差？',
      '我们主推的这几个系列表现怎么样？',
      '新品卖得动吗？',
    ],
  },
  {
    title: '客户',
    questions: [
      '最大的 10 个客户是谁？',
      '哪些客户最近不买了？是不是要流失？（S06）',
      '大客户这个月掉了没？',
    ],
  },
  {
    title: '渠道 / 人',
    questions: [
      '线上和线下哪个贡献大？',
      '哪个销售员的业绩最差？',
    ],
  },
  {
    title: '经营指标',
    questions: [
      '这个月退款多不多？净销售额多少？',
      '毛利率怎么样？',
      '各区域目标完成率谁最差？（S04）',
      '老客户复购率有没有提升？',
    ],
  },
  {
    title: '追因 / 下钻',
    questions: [
      '这个月整体为什么下滑？（不光是华东）',
      '有没有哪里不太对劲？（异常）',
      '华东少的那部分，具体是哪几笔大单没了？',
    ],
  },
  {
    title: '操作 / 交互',
    questions: [
      '那华南呢？（追问承接）',
      '换个角度再给我看看。',
      '帮我把这份分析整理成报告发我。',
    ],
  },
];
