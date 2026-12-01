const prompts = [
  { eyebrow: '销售概览', text: '2026 年 10 月的销售额是多少，有多少订单？' },
  { eyebrow: '趋势分析', text: '最近六个月销售趋势有什么变化？' },
  { eyebrow: '结构洞察', text: '哪些区域对本月销售贡献最大？' },
];

export function WelcomeScreen({ onSelect }: { onSelect: (prompt: string) => void }) {
  return <section className="welcome" aria-labelledby="welcome-title">
    <span className="welcome-kicker">AI 驱动的可信经营分析</span>
    <h1 id="welcome-title">今天想了解什么？</h1>
    <p>直接描述你的经营问题。推荐场景只是示例，不会限制可提问的内容。</p>
    <div className="prompt-grid" aria-label="推荐问题">
      {prompts.map(prompt => <button type="button" className="prompt-card" key={prompt.text} onClick={() => onSelect(prompt.text)}>
        <span>{prompt.eyebrow}</span><strong>{prompt.text}</strong><small>使用这个示例问题 →</small>
      </button>)}
    </div>
  </section>;
}
