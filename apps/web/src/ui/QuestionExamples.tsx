import { SALES_DEMO_AS_OF } from '@eaa/shared';
import { questionExamples } from '../questionExamples';
import { AppShell } from './AppShell';

const daily = import.meta.env.VITE_ANALYSIS_V1_DAILY === '1';
const comparisonEnabled = daily || import.meta.env.VITE_ANALYSIS_V1_DEMO === '1';
const requirements: Partial<Record<keyof typeof questionExamples, string>> = {
  comparison: comparisonEnabled ? undefined : '需使用日常问答或 V1 演示模式',
  ranking: daily && import.meta.env.VITE_ANALYSIS_S03 === '1' ? undefined : '需在日常问答中启用区域排名',
  quarter: daily && import.meta.env.VITE_ANALYSIS_S05 === '1' ? undefined : '需在日常问答中启用季度分析',
};
const demoAsOf = new Date(SALES_DEMO_AS_OF).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
});

export function QuestionExamples() {
  return <AppShell activePage="examples">
    <section className="examples-page" aria-labelledby="examples-title">
      <header className="examples-heading">
        <h1 id="examples-title">问题示例</h1>
        <a href="/">返回问答</a>
      </header>
      <p className="examples-as-of">相对时间按演示数据基准 {demoAsOf} 北京时间解释。</p>
      <div className="examples-grid">
        {(Object.keys(questionExamples) as Array<keyof typeof questionExamples>).map(key => {
          const group = questionExamples[key];
          const requirement = requirements[key];
          return <section className="examples-group" key={key} aria-labelledby={`example-${key}`}>
            <h2 id={`example-${key}`}>{group.title}</h2>
            <p>{group.description}</p>
            {requirement && <p className="examples-requirement">{requirement}</p>}
            <ul>
              {Object.values(group.questions).map(question => <li key={question}>{question}</li>)}
            </ul>
          </section>;
        })}
      </div>
    </section>
  </AppShell>;
}
