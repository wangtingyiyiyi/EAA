import { SALES_DEMO_AS_OF } from '@eaa/shared';
import { otherQuestionTopics, questionExamples, showQuarterExamples, showRegionRankingExamples } from '../questionExamples';
import { AppShell } from './AppShell';

const daily = import.meta.env.VITE_ANALYSIS_V1_DAILY === '1';
const comparisonEnabled = daily || import.meta.env.VITE_ANALYSIS_V1_DEMO === '1';
const requirements: Partial<Record<keyof typeof questionExamples, string>> = {
  comparison: comparisonEnabled ? undefined : '需使用日常问答或 V1 演示模式',
  ranking: showRegionRankingExamples ? undefined : '需在日常问答中启用区域排名',
  quarter: showQuarterExamples ? undefined : '需在日常问答中启用季度分析',
};
const demoAsOf = new Date(SALES_DEMO_AS_OF).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
});

function ExampleQuestions({ supported = [], planned }: { supported?: readonly string[]; planned: readonly string[] }) {
  return <ul>
    {supported.map(question => <li key={question}>{question}</li>)}
    {planned.map(question => <li key={question} className="examples-question--planned">
      <span className="sr-only">待支持 </span>
      {question}
    </li>)}
  </ul>;
}

export function QuestionExamples() {
  return <AppShell activePage="examples">
    <section className="examples-page" aria-labelledby="examples-title">
      <header className="examples-header">
        <div className="examples-heading">
          <h1 id="examples-title">问题示例</h1>
          <a href="/">返回问答</a>
        </div>
        <p className="examples-as-of">相对时间按演示数据基准 {demoAsOf} 北京时间解释。</p>
        <p className="examples-legend">红点灰字标记待支持问题，供未来能力规划参考。</p>
      </header>
      <div className="examples-scroll" role="region" aria-label="示例题目清单" tabIndex={0}>
        <div className="examples-grid">
          {(Object.keys(questionExamples) as Array<keyof typeof questionExamples>).map(key => {
            const group = questionExamples[key];
            const requirement = requirements[key];
            return <section className="examples-group" key={key} aria-labelledby={`example-${key}`}>
              <h2 id={`example-${key}`}>{group.title}</h2>
              <p>{group.description}</p>
              {requirement && <p className="examples-requirement">{requirement}</p>}
              <ExampleQuestions supported={Object.values(group.questions)} planned={group.planned} />
            </section>;
          })}
          <section className="examples-group examples-group--other" aria-labelledby="example-other">
            <h2 id="example-other">其他主题</h2>
            <div className="examples-topics">
              {otherQuestionTopics.map(topic => <div key={topic.title}>
                <h3>{topic.title}</h3>
                <ExampleQuestions planned={topic.questions} />
              </div>)}
            </div>
          </section>
        </div>
      </div>
    </section>
  </AppShell>;
}
