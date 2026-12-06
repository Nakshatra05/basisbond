import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, CircleDot,
  Clock3, ExternalLink, Filter, Layers3, LockKeyhole, Plus, RefreshCw, Wallet, Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { decodeEventLog, formatEther } from 'viem';
import { explorer, findSettlementRound, listingStatus, oracle, readQuote } from '../protocol/config.mjs';
import { AgentPolicy } from './AgentPolicy.jsx';
import { ClaimForm, ForecastActions, ForecastTerms, PublishForm } from './ForecastForms.jsx';
import { abi, address, client, errorMessage, pageSize, useMarket, useWallet, walletFor } from './market-data.js';
import { Brand, docs, Modal, Network, Notice, OutLink, sameAddress, shorten, TxLink, usd, when } from './shared.jsx';

const filters = ['All', 'Open', 'Funded', 'Resolved'];
const resolved = new Set(['Hit', 'Miss', 'Voided', 'Cancelled']);
const funded = new Set(['Funded', 'Awaiting proof', 'Refund due']);

function idFromUrl() {
  const value = new URLSearchParams(window.location.search).get('listing');
  if (!value || !/^\d{1,78}$/.test(value)) return null;
  const id = BigInt(value);
  return id > 0n && id < 2n ** 256n ? id : null;
}

function Status({ status }) {
  const style = status === 'Open' || status === 'Hit' ? 'green'
    : funded.has(status) ? 'violet' : status === 'Miss' ? 'red' : 'muted';
  return <span className={`status-pill ${style}`}><i />{status}</span>;
}

function ForecastCard({ listing, status, onSelect }) {
  const Direction = listing.above ? ArrowUpRight : ArrowDownRight;
  return <article className="forecast-card">
    <div className="forecast-top"><div className="forecast-id mono"><span className={`direction ${listing.above ? 'lime' : 'violet'}`}><Direction size={20} /></span> #{String(listing.id)}</div><Status status={status} /></div>
    <div><span className="mono eyebrow">ETH / USD {listing.above ? 'AT OR ABOVE' : 'AT OR BELOW'}</span><h3>{usd(listing.target, true)}</h3><p className="deadline"><Clock3 size={15} /> {when(listing.maturity)}</p></div>
    <div className="forecast-economics"><div><span>Premium</span><strong>{formatEther(listing.premium)} <small>ETH</small></strong></div>
      <div><span>Maker bond</span><strong>{formatEther(listing.bond)} <small>ETH</small></strong></div></div>
    <button className="button wide forecast-detail" onClick={() => onSelect(listing.id)}>View forecast <ArrowUpRight size={17} /></button>
  </article>;
}

function Empty({ icon: Icon, title, children, action }) {
  return <div className="empty"><span className="empty-icon"><Icon size={28} /></span><h3>{title}</h3><p>{children}</p>{action}</div>;
}

function TxNotice({ tx }) {
  if (!tx) return null;
  return <Notice tone={tx.stage === 'success' ? 'success' : tx.stage === 'error' ? 'error' : 'neutral'}>
    <strong>{tx.message}</strong> {tx.hash && <TxLink hash={tx.hash} />}
  </Notice>;
}

export function Market() {
  const wallet = useWallet();
  const [view, setView] = useState('market');
  const [filter, setFilter] = useState('All');
  const [cursor, setCursor] = useState(0n);
  const [selectedId, setSelectedId] = useState(idFromUrl);
  const [form, setForm] = useState(null);
  const [revision, setRevision] = useState(0);
  const [tx, setTx] = useState(null);
  const [inFlight, setInFlight] = useState(false);
  const transactionLock = useRef(false);
  const [settlement, setSettlement] = useState({ searching: false, message: null });
  const { account, provider, connect, connecting, connectionError, dismissConnectionError } = wallet;
  const state = useMarket({ wallet: account, view, cursor, selectedId, revision });
  const now = state.block?.timestamp ?? BigInt(Math.floor(Date.now() / 1000));
  const cutoffPassed = state.quote && state.block && (state.quote.at > now || now - state.quote.at > 86400n);
  const quoteStatus = state.quote ? (cutoffPassed ? 'Stale quote' : 'Chainlink feed') : state.loading ? 'Connecting' : 'Quote unavailable';
  const status = state.selected ? listingStatus(state.selected, now) : null;
  const rows = state.listings.filter((listing) => {
    const current = listingStatus(listing, now);
    return filter === 'All' || (filter === 'Open' && current === 'Open') ||
      (filter === 'Funded' && funded.has(current)) || (filter === 'Resolved' && resolved.has(current));
  });
  const across = BigInt(pageSize);
  const older = view === 'activity'
    ? (cursor + across < state.activityTotal ? cursor + across : null)
    : (state.listings.length && state.listings.at(-1).id > 1n ? state.listings.at(-1).id - 1n : null);
  const newer = view === 'activity'
    ? (cursor > across ? cursor - across : 0n)
    : (cursor + across < state.total ? cursor + across : 0n);

  useEffect(() => {
    const sync = () => {
      setSelectedId(idFromUrl());
      setSettlement({ searching: false, message: null });
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  function openListing(id) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('listing', String(id));
    else url.searchParams.delete('listing');
    window.history.replaceState(null, '', url);
    setSelectedId(id);
    setSettlement({ searching: false, message: null });
  }

  function changeView(next) {
    setView(next);
    setCursor(0n);
    setFilter('All');
  }

  function close() {
    setForm(null);
    if (selectedId) openListing(null);
    if (tx?.stage === 'error') setTx(null);
    dismissConnectionError();
  }

  const walletLink = !provider && <OutLink className="button button-lime" href={`https://link.metamask.io/dapp/${window.location.host}${window.location.pathname}${window.location.search}`}>Open in MetaMask</OutLink>;
  const walletNotice = connectionError && <div className="flow"><Notice tone="error">{connectionError}</Notice>{walletLink}</div>;

  async function run(functionName, args, value) {
    if (transactionLock.current) return;
    if (!account) {
      await connect();
      return;
    }
    if (!address) return;
    transactionLock.current = true;
    setInFlight(true);
    let hash;
    try {
      setTx({ stage: 'pending', message: 'Checking your transaction…' });
      const signer = await walletFor(provider, account);
      const input = typeof args === 'function' ? await args() : args;
      const { request } = await client.simulateContract({ address, abi, functionName, args: input, value, account });
      setTx({ stage: 'pending', message: 'Confirm the request in your wallet.' });
      hash = await signer.writeContract(request);
      setTx({ stage: 'pending', message: 'Waiting for Sepolia confirmation.', hash });
      let replacement;
      const receipt = await client.waitForTransactionReceipt({
        hash, timeout: 90_000, onReplaced: ({ reason }) => { replacement = reason; },
      });
      hash = receipt.transactionHash;
      if (replacement && replacement !== 'repriced') {
        setRevision((value) => value + 1);
        throw new Error(replacement === 'cancelled' ? 'The wallet cancelled this transaction.' : 'The wallet replaced this transaction.');
      }
      if (receipt.status !== 'success') throw new Error('Sepolia reported a reverted transaction.');
      if (functionName === 'list') {
        for (const log of receipt.logs) {
          if (!sameAddress(log.address, address)) continue;
          try {
            const issued = decodeEventLog({ abi, ...log, eventName: 'Listed' });
            openListing(issued.args.id);
            break;
          } catch {
            // A receipt may contain logs from other calls in the same wallet batch.
          }
        }
        setCursor(0n);
        setFilter('All');
      }
      setForm(null);
      setTx({ stage: 'success', message: 'Confirmed on Sepolia.', hash: receipt.transactionHash });
      setRevision((value) => value + 1);
    } catch (error) {
      setTx({ stage: 'error', message: errorMessage(error), hash });
    } finally {
      transactionLock.current = false;
      setInFlight(false);
    }
  }

  async function settle() {
    if (!state.selected || settlement.searching) return;
    if (!account) {
      await connect();
      return;
    }
    setSettlement({ searching: true, message: null });
    try {
      const result = await findSettlementRound(client, state.selected, await readQuote(client));
      if (result) await run('settle', [state.selected.id, result.round]);
      setSettlement({
        searching: false,
        message: result ? null : 'No qualifying Chainlink round is available in the observation window yet.',
      });
    } catch (error) {
      setSettlement({ searching: false, message: errorMessage(error) });
    }
  }

  function publish({ above, target, lead, premium, bond }) {
    return run('list', async () => [above, target, (await client.getBlock()).timestamp + lead, premium], bond);
  }

  const dialogBusy = inFlight || settlement.searching;
  const empty = !address
    ? <Empty icon={Layers3} title="Market address required">Configure the published Sepolia contract to load forecasts.</Empty>
    : view === 'activity' && !account
      ? <Empty icon={Wallet} title="Connect to view your activity" action={<button className="button button-lime" onClick={connect} disabled={connecting}>Connect wallet <ArrowUpRight size={17} /></button>}>Your published forecasts, funded positions and payout balance are indexed by your wallet address.</Empty>
      : state.listings.length
        ? <Empty icon={Filter} title="No matches on this page" action={<button className="button" onClick={() => setFilter('All')}>Clear filter</button>}>Try another status or browse an older page.</Empty>
        : <Empty icon={Layers3} title={view === 'activity' ? 'Your activity is empty' : 'No forecasts listed yet'} action={<button className="button button-lime" onClick={() => setForm('publish')}>Publish a forecast <Plus size={17} /></button>}>Forecasts appear here after Sepolia confirms them.</Empty>;

  return <>
    <a className="skip" href="#main">Skip to content</a>
    <header className="site-header app-header"><div className="header-inner">
      <Brand /><div className="app-header-actions"><Network /><OutLink className="docs-link" href={docs}><BookOpen size={17} /> Docs</OutLink>
        <button className={`button ${account ? '' : 'button-dark'} wallet-button`} onClick={account ? () => changeView('activity') : connect} disabled={connecting} aria-label={account ? `View activity for ${account}` : 'Connect wallet'}><Wallet size={17} /> {connecting ? 'Connecting…' : account ? shorten(account) : 'Connect wallet'}</button></div>
    </div></header>
    <main id="main" className="app-main wrap">
      <div className="app-title">
        <div><div className="app-title-links"><a className="back-link" href="/"><ArrowLeft size={14} /> BasisBond home</a><Network /></div><h1>Forecast market<span>.</span></h1><p>Explore collateralized ETH/USD forecasts and settle positions onchain.</p></div>
        <button className="button button-lime button-big" disabled={!address} onClick={() => { setTx(null); setForm('publish'); }}><Plus size={21} /> Publish forecast</button>
      </div>
      <div className="market-metrics">
        <article className="metric"><div className="metric-icon lime"><Activity size={21} /></div><div><p>ETH / USD</p><strong>{state.quote ? usd(state.quote.price) : '—'}</strong><OutLink href={`${explorer}/address/${oracle}`}>{quoteStatus}</OutLink></div></article>
        <article className="metric"><div className="metric-icon violet"><Layers3 size={21} /></div><div><p>Forecasts listed</p><strong>{address && state.block && !state.error ? String(state.total) : '—'}</strong>{address && <OutLink href={`${explorer}/address/${address}`}>Market contract</OutLink>}</div></article>
        <article className="metric"><div className="metric-icon peach"><LockKeyhole size={21} /></div><div><p>Available payout</p><strong>{account && !state.loading && !state.error ? `${formatEther(state.balance)} ETH` : '—'}</strong>
          {account ? <button className="metric-link" disabled={!state.balance} onClick={() => { setTx(null); setForm('claim'); }}>Withdraw <ArrowUpRight size={14} /></button> : <span>Connect to view balance</span>}</div></article>
      </div>
      {!form && !selectedId && <TxNotice tx={tx} />}
      <div className="market-toolbar">
        <nav className="view-tabs" aria-label="Market views"><button aria-pressed={view === 'market'} onClick={() => changeView('market')}><CircleDot size={17} /> All forecasts</button><button aria-pressed={view === 'activity'} onClick={() => changeView('activity')}><Wallet size={16} /> My activity</button></nav>
        <button className="button icon-button" aria-label="Refresh market" disabled={state.loading} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={18} /></button>
      </div>
      <div className="market-subhead">
        <div className="filter-row" aria-label="Filter the current page">{filters.map((value) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>)}</div>
        {state.block && <OutLink className="block-link mono" href={`${explorer}/block/${state.block.number}`}><Zap size={15} /> BLOCK {String(state.block.number)}</OutLink>}
      </div>
      {state.error ? <Notice tone="error">{state.error} <button className="inline-button" onClick={() => setRevision((value) => value + 1)}>Retry</button></Notice>
        : state.loading ? <Notice>Reading Sepolia…</Notice>
          : rows.length ? <div className="forecast-grid">{rows.map((listing) => <ForecastCard key={String(listing.id)} listing={listing} status={listingStatus(listing, now)} onSelect={openListing} />)}</div> : empty}
      {(Boolean(cursor) || older !== null) && <nav className="pagination" aria-label="Forecast pages"><button className="button" disabled={!cursor || state.loading} onClick={() => setCursor(newer)}><ArrowLeft size={17} /> Newer</button><button className="button" disabled={older === null || state.loading} onClick={() => setCursor(older)}>Older <ArrowRight size={17} /></button></nav>}
    </main>
    <footer className="site-footer app-footer"><div className="wrap footer-inner"><Brand /><span>ETH/USD forecasts on Ethereum Sepolia</span><OutLink href={docs}>Protocol docs</OutLink></div></footer>
    {connectionError && !form && !selectedId && <Modal title="Connect a wallet" onClose={dismissConnectionError}><div className="modal-body flow">{walletNotice}</div></Modal>}
    {form === 'publish' && <Modal title="Publish a forecast" eyebrow="MAKER ORDER" onClose={close} locked={dialogBusy}>
      <div className="modal-notices"><TxNotice tx={tx} />{walletNotice}</div>
      <PublishForm quote={state.quote} block={state.block} disabled={dialogBusy || connecting} onSubmit={publish} />
    </Modal>}
    {form === 'claim' && <Modal title="Withdraw payout" eyebrow="WALLET BALANCE" onClose={close} locked={dialogBusy}>
      <div className="modal-notices"><TxNotice tx={tx} />{walletNotice}</div>
      <ClaimForm account={account} balance={state.balance} disabled={dialogBusy} onSubmit={(recipient) => run('claim', [recipient])} />
    </Modal>}
    {selectedId && !form && <Modal title={`Forecast #${selectedId}`} eyebrow="ETH / USD" onClose={close} locked={dialogBusy}>
      <div className="modal-body flow">
        <TxNotice tx={tx} />
        {walletNotice}
        {state.selected && state.selected.id === selectedId ? <>
          <div className="detail-top"><Status status={status} /><OutLink href={`${explorer}/address/${state.selected.maker}`}><ExternalLink size={14} /> Maker {shorten(state.selected.maker)}</OutLink></div>
          <ForecastTerms listing={state.selected} />
          <ForecastActions key={String(selectedId)} listing={state.selected} account={account} status={status} disabled={dialogBusy || connecting} onIntent={run} onSettle={settle} settlement={settlement} now={now} />
          <AgentPolicy key={`policy-${selectedId}`} listing={state.selected} wallet={account} quote={state.quote} now={now} />
        </> : state.loading ? <Notice>Loading forecast…</Notice> : <Notice tone="error">{state.detailError || state.error || 'This forecast is unavailable.'}</Notice>}
      </div>
    </Modal>}
  </>;
}
