import { cutoff } from './config.mjs';

const bps = 10_000n;

export function evaluateListing(listing, { now, quote, account, policy }) {
  const reasons = [];
  const bondBps = listing.bond * bps / listing.premium;
  const difference = listing.target >= (quote?.price ?? 0n)
    ? listing.target - (quote?.price ?? 0n) : quote.price - listing.target;
  const quoteValid = quote?.price > 0n && quote.at <= now && now - quote.at <= policy.maxQuoteAge;
  const distanceBps = quoteValid ? (difference * bps + quote.price - 1n) / quote.price : null;
  const buyTime = listing.maturity - now - cutoff;
  if (listing.status !== 0) reasons.push('Listing is no longer open');
  if (account && listing.maker.toLowerCase() === account.toLowerCase()) reasons.push('Signer is the maker');
  if (buyTime < policy.minBuyTime || buyTime <= 0n) reasons.push('Funding window is too short');
  if (listing.premium > policy.maxPremium) reasons.push('Premium exceeds cap');
  if (bondBps < policy.minBondBps) reasons.push('Collateral ratio is below the floor');
  if (policy.direction !== 'either' && (listing.above ? 'above' : 'below') !== policy.direction) reasons.push('Direction is outside policy');
  if (!quoteValid) reasons.push('A fresh oracle observation is required');
  if (distanceBps !== null && distanceBps > policy.maxDistanceBps) reasons.push('Target is outside the price-distance limit');

  return { id: listing.id, decision: reasons.length ? 'skip' : 'eligible', reasons, bondBps, distanceBps, buyTime, listing };
}

export function chooseListing(evaluations) {
  return evaluations.filter(({ decision }) => decision === 'eligible').sort((a, b) => {
    if (a.bondBps !== b.bondBps) return a.bondBps > b.bondBps ? -1 : 1;
    if (a.listing.premium !== b.listing.premium) return a.listing.premium < b.listing.premium ? -1 : 1;
    return a.id < b.id ? -1 : Number(a.id > b.id);
  })[0];
}
