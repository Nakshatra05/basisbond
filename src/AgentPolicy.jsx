import { Code2 } from 'lucide-react';
import { useState } from 'react';
import { formatEther, parseEther } from 'viem';
import { evaluateListing } from '../protocol/policy.mjs';
import { OutLink, repo } from './shared.jsx';

const defaults = { premium: '0.005', collateral: '150', distance: '5', direction: 'either' };

function percent(value) {
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, decimal = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(decimal.padEnd(2, '0'));
}

export function AgentPolicy({ listing, wallet, quote, now }) {
  const [form, setForm] = useState(defaults);
  const maxPremium = /^\d{1,3}(\.\d{1,18})?$/.test(form.premium) ? parseEther(form.premium) : 0n;
  const minBondBps = percent(form.collateral);
  const maxDistanceBps = percent(form.distance);
  const valid = maxPremium > 0n && minBondBps >= 10000n && maxDistanceBps !== null;
  const result = valid ? evaluateListing(listing, {
    now, quote, account: wallet,
    policy: { maxPremium, minBondBps, maxDistanceBps, direction: form.direction, maxQuoteAge: 3600n, minBuyTime: 90n },
  }) : null;
  const change = ({ target }) => setForm((current) => ({ ...current, [target.name]: target.value }));

  return <details className="policy-panel">
    <summary>Evaluate with agent policy</summary>
    <div className="flow">
      <p className="body-copy">Apply the buyer agent's policy to this forecast and the latest oracle observation.</p>
      <div className="form-grid">
        <label>Max premium (ETH)<input name="premium" value={form.premium} onChange={change} inputMode="decimal" maxLength={22} /></label>
        <label>Min bond ratio (%)<input name="collateral" value={form.collateral} onChange={change} inputMode="decimal" maxLength={7} /></label>
        <label>Max price distance (%)<input name="distance" value={form.distance} onChange={change} inputMode="decimal" maxLength={7} /></label>
        <label>Maker direction<select name="direction" value={form.direction} onChange={change}>
          <option value="either">Either</option><option value="above">At or above</option><option value="below">At or below</option>
        </select></label>
      </div>
      {result ? <div className={`policy-result ${result.decision}`} aria-live="polite">
        <strong>{result.decision === 'eligible' ? 'Eligible under this policy' : 'Skipped under this policy'}</strong>
        {result.reasons.length ? <ul>{result.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          : <p>{formatEther(listing.premium)} ETH premium · {String(result.bondBps)} bond bps · {String(result.distanceBps)} price-distance bps</p>}
      </div> : <p className="hint">Enter a positive premium, a bond ratio of at least 100%, and a price-distance limit.</p>}
      <OutLink href={`${repo}#agent-operator-guide`} className="policy-link"><Code2 size={15} /> Use the buyer agent</OutLink>
    </div>
  </details>;
}
