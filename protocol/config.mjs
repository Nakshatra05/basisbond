import { createPublicClient, fallback, getAddress, http, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';

export const chain = sepolia;
export const oracle = '0x694AA1769357215DE4FAC081bf1f309aDC325306';
export const publicRpc = 'https://ethereum-sepolia-rpc.publicnode.com';
export const explorer = sepolia.blockExplorers.default.url;
export const cutoff = 300n;
export const observationWindow = 86400n;
export const proofWindow = 86400n;
export const statusLabels = ['Open', 'Funded', 'Hit', 'Miss', 'Voided', 'Cancelled'];
export const feedAbi = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function getRoundData(uint80) view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

export function readClient(rpcUrl) {
  const urls = [...new Set([rpcUrl, publicRpc, 'https://rpc.sepolia.org', 'https://sepolia.drpc.org'].filter(Boolean))];
  return createPublicClient({
    chain,
    transport: fallback(urls.map((url) => http(url, { timeout: 6000, retryCount: 0 })), { retryCount: 1 }),
    pollingInterval: 4000,
  });
}

export function marketAddress(value) {
  try {
    return value && !/^0x0{40}$/i.test(value) ? getAddress(value) : null;
  } catch {
    return null;
  }
}

export function listingStatus(listing, now) {
  if (listing.status === 0 && now + cutoff >= listing.maturity) return 'Unfilled';
  if (listing.status === 1 && now >= listing.maturity + observationWindow + proofWindow) return 'Refund due';
  if (listing.status === 1 && now >= listing.maturity) return 'Awaiting proof';
  return statusLabels[listing.status];
}

const phase = (round) => round >> 64n;

export async function readQuote(client) {
  const [round, price, , at, answeredIn] = await client.readContract({
    address: oracle, abi: feedAbi, functionName: 'latestRoundData',
  });
  if (round === 0n || price <= 0n || at === 0n || answeredIn < round) {
    throw new Error('Chainlink returned an incomplete observation.');
  }
  return { round, price, at };
}

export async function findSettlementRound(client, listing, latest) {
  if (latest.at < listing.maturity) return null;
  if (phase(latest.round) !== phase(listing.referenceRound)) {
    throw new Error('The feed phase changed. A historical round from the listing phase can be entered manually.');
  }
  let low = listing.referenceRound;
  let high = latest.round;
  let at = latest.at;
  while (high - low > 1n) {
    const mid = (low + high) / 2n;
    const [round, price, , timestamp, answeredIn] = await client.readContract({
      address: oracle, abi: feedAbi, functionName: 'getRoundData', args: [mid],
    });
    if (round !== mid || price <= 0n || timestamp === 0n || answeredIn < round) {
      throw new Error('A historical observation was unavailable from this RPC.');
    }
    if (timestamp < listing.maturity) {
      low = mid;
    } else {
      high = mid;
      at = timestamp;
    }
  }
  return at <= listing.maturity + observationWindow ? { round: high, at } : null;
}
