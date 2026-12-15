import { Icon } from './Icon';

export function WelcomeScreen({ prompts, onSelect }: { prompts: readonly string[]; onSelect: (prompt: string) => void }) {
  return <section className="welcome" aria-labelledby="welcome-title">
    <div className="welcome-symbol"><Icon name="star" size={46} /><Icon name="star" size={16} /></div>
    <span className="welcome-kicker">AI 驱动的可信经营分析</span>
    <h1 id="welcome-title">今天想了解什么？</h1>
    <p>直接描述你的经营问题。推荐场景只是示例，不会限制可提问的内容。</p>
    <div className="prompt-grid" aria-label="推荐问题">
      {prompts.map(prompt => <button type="button" className="prompt-card" key={prompt} aria-label={prompt} onClick={() => onSelect(prompt)}>
        <strong>{prompt}</strong><small>使用这个示例问题 →</small>
      </button>)}
    </div>
  </section>;
}
