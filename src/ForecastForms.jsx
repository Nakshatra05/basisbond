import { ArrowUpRight, ChevronDown, LockKeyhole } from 'lucide-react';
import { useState } from 'react';
import { formatEther, isAddress, parseEther, parseUnits } from 'viem';
import { observationWindow, proofWindow } from '../protocol/config.mjs';
import { Notice, sameAddress, usd, when } from './shared.jsx';

const minAmount = parseEther('0.000001');
const maxAmount = parseEther('10');

function amount(value, places) {
  const input = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(input) || (input.split('.')[1]?.length ?? 0) > places) {
    throw new Error(`Use a positive decimal with up to ${places} decimal places.`);
  }
  return parseUnits(input, places);
}

export function PublishForm({ quote, block, disabled, onSubmit }) {
  const [direction, setDirection] = useState('above');
  const [validation, setValidation] = useState(null);

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const target = amount(form.get('target'), 8);
      const premium = amount(form.get('premium'), 18);
      const bond = amount(form.get('bond'), 18);
      const lead = BigInt(form.get('lead'));
      if (target <= 0n || target > 100_000_000_000_000n) throw new Error('The target must be between $0.00000001 and $1,000,000.');
      if (premium < minAmount || bond < premium || bond > maxAmount) {
        throw new Error('Set a premium of at least 0.000001 ETH and a bond between the premium and 10 ETH.');
      }
      setValidation(null);
      void onSubmit({ above: direction === 'above', target, lead, premium, bond });
    } catch (error) {
      setValidation(error.message);
    }
  }

  const fresh = quote && block && block.timestamp >= quote.at && block.timestamp - quote.at <= 86400n;
  return <form className="modal-body flow" onSubmit={submit}>
    <p className="body-copy">Set the public terms for one buyer. The bond is locked when your wallet publishes the forecast.</p>
    {fresh ? <div className="form-quote"><span>Reference price</span><strong>{usd(quote.price)} ETH/USD</strong></div>
      : <Notice tone="error">Publishing requires a fresh Chainlink observation.</Notice>}
    <fieldset><legend>Direction at maturity</legend>
      <div className="segmented">{['above', 'below'].map((value) =>
        <label className={direction === value ? 'selected' : ''} key={value}><input type="radio" name="direction" value={value} checked={direction === value} onChange={() => setDirection(value)} />{value === 'above' ? 'At or above' : 'At or below'}</label>)}</div>
    </fieldset>
    <div className="form-grid">
      <label>Target price (USD)<input name="target" inputMode="decimal" placeholder="2500.00" maxLength={25} required /></label>
      <label>Time to maturity<span className="select-wrap"><select name="lead" defaultValue="3600">
        <option value="1200">20 minutes</option><option value="3600">1 hour</option><option value="21600">6 hours</option><option value="86400">1 day</option><option value="259200">3 days</option><option value="604200">6 days, 23h 50m</option>
      </select><ChevronDown size={16} /></span></label>
      <label>Buyer premium (ETH)<input name="premium" inputMode="decimal" placeholder="0.001" maxLength={25} required /></label>
      <label>Maker bond (ETH)<input name="bond" inputMode="decimal" placeholder="0.002" maxLength={25} required /></label>
    </div>
    <p className="hint"><LockKeyhole size={15} /> The bond must cover at least 100% of the premium. Funding closes five minutes before maturity.</p>
    {validation && <Notice tone="error">{validation}</Notice>}
    <button className="button button-lime wide" disabled={disabled || !fresh}>Publish with wallet <ArrowUpRight size={18} /></button>
  </form>;
}

export function ForecastTerms({ listing }) {
  return <div className="terms">
    <div><span>Threshold</span><strong>{listing.above ? '≥' : '≤'} {usd(listing.target, true)}</strong></div>
    <div><span>Maturity</span><strong>{when(listing.maturity)}</strong></div>
    <div><span>Premium</span><strong>{formatEther(listing.premium)} ETH</strong></div>
    <div><span>Maker bond</span><strong>{formatEther(listing.bond)} ETH</strong></div>
    <div><span>Opening price</span><strong>{usd(listing.referencePrice)}</strong></div>
    <div><span>Winning payout</span><strong>{formatEther(listing.premium + listing.bond)} ETH</strong></div>
  </div>;
}

export function ForecastActions({ listing, account, status, disabled, onIntent, onSettle, settlement, now }) {
  const [round, setRound] = useState('');
  const [roundError, setRoundError] = useState(null);
  const maker = sameAddress(account, listing.maker);
  const editableRound = /^\d{1,25}$/.test(round);

  return <div className="flow">
    {listing.settlementRound > 0n && <div className="oracle-proof"><strong>Resolved at {usd(listing.settlementPrice)}</strong><span className="mono">Round {String(listing.settlementRound)}</span></div>}
    {status === 'Open' && (
      maker ? <button className="button wide" disabled={disabled} onClick={() => onIntent('cancel', [listing.id])}>Cancel listing</button>
        : <><p className="body-copy">You receive the premium and the maker bond if the forecast misses. If it hits, the maker receives the full escrow.</p>
          <button className="button button-lime wide" disabled={disabled} onClick={() => onIntent('buy', [listing.id], listing.premium)}>Fund {formatEther(listing.premium)} ETH <ArrowUpRight size={18} /></button></>
    )}
    {status === 'Unfilled' && <button className="button wide" disabled={disabled} onClick={() => onIntent('cancel', [listing.id])}>Close and return maker bond</button>}
    {status === 'Awaiting proof' && <>
      <p className="body-copy">The contract requires the first eligible round at or after maturity. A proof can be submitted until {when(listing.maturity + observationWindow + proofWindow)}.</p>
      <button className="button button-lime wide" disabled={disabled || settlement.searching} onClick={onSettle}>{settlement.searching ? 'Checking oracle rounds…' : 'Find oracle round and settle'} <ArrowUpRight size={18} /></button>
      {settlement.message && <p className="hint" role="status">{settlement.message}</p>}
      <details><summary>Enter a round ID</summary><form className="flow" onSubmit={(event) => {
        event.preventDefault();
        if (!editableRound || BigInt(round) >= 2n ** 80n) {
          setRoundError('Enter a valid Chainlink round ID.');
          return;
        }
        setRoundError(null);
        onIntent('settle', [listing.id, BigInt(round)]);
      }}>
        <label>Chainlink round<input value={round} onChange={(event) => setRound(event.target.value)} inputMode="numeric" maxLength={25} required /></label>
        {roundError && <Notice tone="error">{roundError}</Notice>}
        <button className="button" disabled={disabled}>Submit proof</button>
      </form></details>
    </>}
    {status === 'Refund due' && <button className="button button-lime wide" disabled={disabled} onClick={() => onIntent('voidStale', [listing.id])}>Credit both refunds <ArrowUpRight size={18} /></button>}
    {status === 'Funded' && now < listing.maturity && <p className="hint"><LockKeyhole size={15} /> The premium and bond stay in escrow until maturity.</p>}
  </div>;
}

export function ClaimForm({ account, balance, disabled, onSubmit }) {
  const [error, setError] = useState(null);
  return <form className="modal-body flow" onSubmit={(event) => {
    event.preventDefault();
    const recipient = String(new FormData(event.currentTarget).get('recipient')).trim();
    if (!isAddress(recipient, { strict: false }) || /^0x0{40}$/i.test(recipient)) {
      setError('Enter a valid nonzero Ethereum address.');
      return;
    }
    setError(null);
    onSubmit(recipient.toLowerCase());
  }}>
    <div className="form-quote"><span>Available to withdraw</span><strong>{formatEther(balance)} ETH</strong></div>
    <label>Recipient address<input name="recipient" defaultValue={account} autoComplete="off" spellCheck={false} required /></label>
    {error && <Notice tone="error">{error}</Notice>}
    <button className="button button-lime wide" disabled={disabled || balance === 0n}>Withdraw with wallet <ArrowUpRight size={18} /></button>
  </form>;
}
