import { useEffect, useState } from 'react';
import { createWalletClient, custom, getAddress } from 'viem';
import artifact from '../generated/BasisBond.json';
import deployment from '../deployments/sepolia.json';
import { chain, marketAddress, publicRpc, readClient, readQuote } from '../protocol/config.mjs';

export const abi = artifact.abi;
export const address = marketAddress(import.meta.env.VITE_MARKET_ADDRESS || deployment.address);
export const client = readClient(import.meta.env.VITE_SEPOLIA_RPC_URL);
export const pageSize = 9;

export function errorMessage(error) {
  if (error?.code === 4001 || error?.cause?.code === 4001 || error?.name === 'UserRejectedRequestError') {
    return 'The wallet request was declined.';
  }
  if (error?.message?.includes('could not be found') || error?.name === 'TransactionReceiptNotFoundError') {
    return 'Confirmation is still pending. Open the transaction to check its latest status.';
  }
  const messages = {
    InvalidTerms: 'Check the target, deadline, premium and collateral.',
    InvalidRound: 'The oracle round is unavailable or does not prove the settlement.',
    InvalidListing: 'This forecast ID does not exist.',
    InvalidState: 'The forecast has changed onchain. Refresh and check its current status.',
    TooEarly: 'The forecast is outside the permitted time window for this action.',
    WindowClosed: 'The time window for this action has closed.',
    Unauthorized: 'The connected wallet cannot perform this action.',
    WrongValue: 'The transaction value must equal the listed premium.',
    EmptyClaim: 'This wallet has no balance to withdraw.',
    TransferFailed: 'The payout could not be sent to this recipient.',
  };
  const reverted = Object.keys(messages).find((name) => error?.message?.includes(name));
  return (reverted ? messages[reverted] : error?.shortMessage || error?.message || 'The request could not be completed.').slice(0, 240);
}

function readMarket(functionName, args, blockNumber) {
  return client.readContract({ address, abi, functionName, args, blockNumber });
}

export function useMarket({ wallet, view, cursor, selectedId, revision }) {
  const [state, setState] = useState({ loading: true, listings: [], quote: null, block: null, total: 0n, balance: 0n, activityTotal: 0n });
  useEffect(() => {
    let current = true;
    let reading = false;
    setState((previous) => ({ ...previous, loading: true, error: null, selected: null, balance: 0n, listings: [] }));

    async function refresh() {
      if (reading) return;
      reading = true;
      try {
        const [blockResult, quoteResult] = await Promise.allSettled([client.getBlock(), readQuote(client)]);
        if (!current) return;
        const block = blockResult.status === 'fulfilled' ? blockResult.value : null;
        const quote = quoteResult.status === 'fulfilled' ? quoteResult.value : null;
        const market = { block, quote, quoteError: quoteResult.status === 'rejected' };
        if (!address) {
          setState((previous) => ({ ...previous, ...market, loading: false }));
          return;
        }
        if (!block) throw blockResult.reason;
        const at = block.number;
        const [total, balance, rows, detail] = await Promise.allSettled([
          readMarket('listingCount', undefined, at),
          wallet ? readMarket('claimable', [wallet], at) : 0n,
          view === 'activity'
            ? (wallet ? readMarket('getActivity', [wallet, cursor, BigInt(pageSize)], at) : [[], 0n])
            : readMarket('getListings', [cursor, BigInt(pageSize)], at),
          selectedId ? readMarket('getListing', [selectedId], at) : null,
        ]);
        if (!current) return;
        const failed = [total, balance, rows].find((result) => result.status === 'rejected');
        if (failed) {
          setState((previous) => ({ ...previous, ...market, loading: false, error: errorMessage(failed.reason) }));
          return;
        }
        const [listings, activityTotal] = view === 'activity' ? rows.value : [rows.value, 0n];
        setState({
          ...market, total: total.value, balance: balance.value, listings, activityTotal, loading: false,
          selected: detail.status === 'fulfilled' ? detail.value : null,
          detailError: detail.status === 'rejected' ? errorMessage(detail.reason) : null,
        });
      } catch (error) {
        if (current) setState((previous) => ({ ...previous, loading: false, error: errorMessage(error) }));
      } finally {
        reading = false;
      }
    }

    void refresh();
    const timer = window.setInterval(refresh, 25_000);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [wallet, view, cursor, selectedId, revision]);
  return state;
}

export function useWallet() {
  const [account, setAccount] = useState(null);
  const [connectionError, setConnectionError] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const provider = window.ethereum;

  useEffect(() => {
    let current = true;
    if (!provider) return;
    const update = (accounts) => {
      if (current) setAccount(accounts[0] ? getAddress(accounts[0]) : null);
    };
    provider.request({ method: 'eth_accounts' }).then(update).catch(() => {});
    provider.on?.('accountsChanged', update);
    return () => {
      current = false;
      provider.removeListener?.('accountsChanged', update);
    };
  }, [provider]);

  async function connect() {
    if (!provider) {
      setConnectionError('Open BasisBond in an Ethereum wallet browser or install an injected wallet.');
      return;
    }
    setConnecting(true);
    setConnectionError(null);
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      if (!accounts[0]) throw new Error('No wallet account was selected.');
      setAccount(getAddress(accounts[0]));
    } catch (error) {
      setConnectionError(errorMessage(error));
    } finally {
      setConnecting(false);
    }
  }

  return { account, provider, connect, connectionError, connecting, dismissConnectionError: () => setConnectionError(null) };
}

export async function walletFor(provider, account) {
  if (!provider || !account) throw new Error('Connect a wallet to continue.');
  const chainId = `0x${chain.id.toString(16)}`;
  const currentChain = await provider.request({ method: 'eth_chainId' });
  if (Number(currentChain) !== chain.id) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    } catch (error) {
      if (error.code !== 4902 && error.data?.originalError?.code !== 4902) throw error;
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{ chainId, chainName: 'Ethereum Sepolia', nativeCurrency: chain.nativeCurrency, rpcUrls: [publicRpc], blockExplorerUrls: [chain.blockExplorers.default.url] }],
      });
      if (Number(await provider.request({ method: 'eth_chainId' })) !== chain.id) {
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
      }
    }
  }
  return createWalletClient({ account, chain, transport: custom(provider) });
}
