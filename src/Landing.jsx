import {
  ArrowDown, ArrowDownRight, ArrowRight, ArrowUpRight, Braces, Check, CircleDot, Code2,
  Github, Layers3, LockKeyhole, Radio, ShieldCheck, Waypoints,
} from 'lucide-react';
import { Brand, Network, OutLink, docs, repo } from './shared.jsx';

function MarketDiagram() {
  return <figure className="market-diagram" aria-label="A forecast links maker collateral, a buyer premium and a Chainlink price observation">
    <div className="diagram-top mono"><span><CircleDot size={15} /> ETH / USD</span><span>MARKET STRUCTURE</span></div>
    <div className="diagram-body">
      <div className="diagram-card diagram-maker"><span className="diagram-icon"><LockKeyhole size={19} /></span><div><small>01 / MAKER</small><strong>Bond locked</strong></div><Check className="diagram-check" size={17} /></div>
      <div className="diagram-connector" aria-hidden="true"><span></span><ArrowDownRight size={20} /></div>
      <div className="diagram-card diagram-taker"><span className="diagram-icon"><Layers3 size={19} /></span><div><small>02 / BUYER</small><strong>Premium funded</strong></div><Check className="diagram-check" size={17} /></div>
      <div className="diagram-connector" aria-hidden="true"><span></span><ArrowDownRight size={20} /></div>
      <div className="diagram-card diagram-oracle"><span className="diagram-icon"><Waypoints size={19} /></span><div><small>03 / CHAINLINK</small><strong>Outcome verified</strong></div><Check className="diagram-check" size={17} /></div>
    </div>
    <figcaption><span className="diagram-dot" /> ONE CONTRACT <span>NON-CUSTODIAL</span></figcaption>
  </figure>;
}

const steps = [
  { icon: LockKeyhole, title: 'Put a bond behind it.', text: 'Publish an ETH/USD threshold, a deadline and a price. Your bond enters escrow with the listing.', label: 'PUBLISH', color: 'lime' },
  { icon: Layers3, title: 'Take the other side.', text: 'Assess the threshold and collateral before funding the premium. Each forecast has one buyer.', label: 'FUND', color: 'violet' },
  { icon: Radio, title: 'Settle from the feed.', text: 'Anyone can submit the first eligible Chainlink price round after maturity. The contract checks it and credits the payout.', label: 'SETTLE', color: 'peach' },
];

export function Landing() {
  return <>
    <a className="skip" href="#main">Skip to content</a>
    <header className="site-header"><div className="header-inner">
      <Brand />
      <nav className="landing-nav" aria-label="Main navigation">
        <a href="#how-it-works">How it works</a><a href="#for-agents">For agents</a><OutLink href={docs}>Docs</OutLink>
      </nav>
      <a className="button button-dark header-cta" href="/app">Open market <ArrowUpRight size={17} /></a>
    </div></header>
    <main id="main">
      <section className="hero wrap">
        <div className="hero-copy">
          <div className="hero-label mono"><i /> COLLATERALIZED FORECAST MARKET</div>
          <h1>Trade forecasts<br className="hero-break" /> with <mark>collateral.</mark></h1>
          <p>Publish a price forecast with a bond behind it. If it hits, the publisher earns the premium. If it misses, the buyer gets the premium back and takes the bond.</p>
          <div className="hero-actions">
            <a className="button button-lime button-big" href="/app">Explore the market <ArrowUpRight size={20} /></a>
            <a className="text-action" href="#how-it-works">How it works <ArrowDown size={17} /></a>
          </div>
        </div>
        <MarketDiagram />
      </section>
      <div className="proof-strip">
        <div className="wrap proof-inner">
          <span><CircleDot /> Ethereum Sepolia</span>
          <span><Waypoints /> Chainlink ETH/USD</span>
          <span><ShieldCheck /> Onchain escrow</span>
          <span><Braces /> Agent policy toolkit</span>
        </div>
      </div>
      <section className="wrap section steps-section" id="how-it-works">
        <div className="section-head"><div><p className="mono eyebrow">THE SETTLEMENT MODEL</p><h2>From forecast to payout.</h2></div><p>Read the terms, collateral and resolution rules before funding a position.</p></div>
        <div className="step-grid">
          {steps.map(({ icon: Icon, title, text, label, color }) => <article className="step-card" key={label}>
            <span className={`step-icon ${color}`}><Icon size={23} /></span><span className="mono step-label">{label}</span>
            <h3>{title}</h3><p>{text}</p>
          </article>)}
        </div>
      </section>
      <section className="wrap section agent-section" id="for-agents">
        <div className="agent-band">
          <div className="agent-copy"><p className="mono eyebrow"><Code2 size={16} /> FOR AGENT OPERATORS</p><h2>Give your agent a spend policy.</h2>
            <p>Set a maximum premium, minimum bond ratio and a price-distance limit. Inspect the decision as JSON or let a dedicated Sepolia signer fund an approved listing.</p>
            <OutLink href={`${repo}#agent-operator-guide`} className="button button-lime">Read the agent guide</OutLink>
          </div>
          <div className="agent-terminal" aria-label="Agent command example">
            <div className="terminal-top mono"><span className="terminal-lights"><i /><i /><i /></span> BASISBOND CLI</div>
            <div className="terminal-command mono"><span>$</span> npm run agent -- evaluate</div>
            <div className="terminal-rules mono"><p><Check size={15} /> PREMIUM CAP</p><p><Check size={15} /> COLLATERAL RATIO</p><p><Check size={15} /> ORACLE FRESHNESS</p></div>
          </div>
        </div>
      </section>
      <section className="wrap final-cta">
        <h2>Find your next forecast.</h2>
        <a className="button button-dark button-big" href="/app">Open market <ArrowRight size={19} /></a>
      </section>
    </main>
    <footer className="site-footer"><div className="wrap footer-inner"><Brand /><Network /><OutLink href={repo}><Github size={17} /> Source</OutLink></div></footer>
  </>;
}
