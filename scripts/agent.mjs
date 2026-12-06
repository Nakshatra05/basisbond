import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createWalletClient, http, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { chain, explorer, marketAddress, publicRpc, readClient, readQuote } from '../protocol/config.mjs';
import { chooseListing, evaluateListing } from '../protocol/policy.mjs';

const help = `Usage: npm run agent -- <evaluate|fund> [options]
  --id ID               Evaluate or fund a specific listing
  --limit COUNT         Scan up to 24 recent listings (default 12)
  --max-premium ETH     Maximum buyer premium (evaluate default 0.005)
  --min-bond-bps BPS    Minimum maker bond / premium (evaluate default 15000)
  --max-distance-bps N  Maximum distance from oracle quote (evaluate default 500)
  --max-quote-age SEC   Maximum oracle age (default 3600)
  --min-buy-time SEC    Minimum time before funding cutoff (default 90)
  --direction VALUE     above, below or either (evaluate default either)
  --max-total ETH       Maximum premium plus maximum gas cost for fund

Fund requires explicit --max-premium, --min-bond-bps, --max-distance-bps,
--direction and --max-total. Set BASISBOND_AGENT_KEY in the local shell.`;

function decimal(value, name) {
  if (!/^\d{1,8}(\.\d{1,18})?$/.test(value)) throw new Error(`${name} must be a decimal ETH amount.`);
  const amount = parseEther(value);
  if (amount <= 0n) throw new Error(`${name} must be greater than zero.`);
  return amount;
}

function integer(value, min, max, name) {
  if (!/^\d{1,78}$/.test(value) || BigInt(value) < min || BigInt(value) > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return BigInt(value);
}

function emit(value) {
  console.log(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item, 2));
}

async function main() {
  const optionNames = ['id', 'limit', 'max-premium', 'min-bond-bps', 'max-distance-bps', 'max-quote-age', 'min-buy-time', 'direction', 'max-total'];
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { ...Object.fromEntries(optionNames.map((name) => [name, { type: 'string' }])), help: { type: 'boolean' } },
  });
  const [command] = positionals;
  if (values.help || !command) { console.log(help); return; }
  if (positionals.length !== 1 || !['evaluate', 'fund'].includes(command)) throw new Error(help);
  const live = command === 'fund';
  const explicit = ['max-premium', 'min-bond-bps', 'max-distance-bps', 'direction', 'max-total'];
  if (live && explicit.some((name) => !values[name])) throw new Error('Fund requires explicit policy and total cost limits. See --help.');

  const policy = {
    maxPremium: decimal(values['max-premium'] ?? '0.005', '--max-premium'),
    minBondBps: integer(values['min-bond-bps'] ?? '15000', 10_000n, 1_000_000_000n, '--min-bond-bps'),
    maxDistanceBps: integer(values['max-distance-bps'] ?? '500', 0n, 1_000_000n, '--max-distance-bps'),
    maxQuoteAge: integer(values['max-quote-age'] ?? '3600', 1n, 86400n, '--max-quote-age'),
    minBuyTime: integer(values['min-buy-time'] ?? '90', 1n, 86400n, '--min-buy-time'),
    direction: values.direction ?? 'either',
  };
  if (!['above', 'below', 'either'].includes(policy.direction)) throw new Error('--direction must be above, below or either.');
  const maxTotal = live ? decimal(values['max-total'], '--max-total') : 0n;
  const id = values.id ? integer(values.id, 1n, 2n ** 256n - 1n, '--id') : null;
  const limit = integer(values.limit ?? '12', 1n, 24n, '--limit');
  const [{ default: deployment }, artifact] = await Promise.all([
    import('../deployments/sepolia.json', { with: { type: 'json' } }),
    readFile(new URL('../generated/BasisBond.json', import.meta.url), 'utf8').then(JSON.parse),
  ]);
  const address = marketAddress(process.env.MARKET_ADDRESS || deployment.address);
  if (!address) throw new Error('Set MARKET_ADDRESS or deploy the Sepolia market first.');
  const rpc = process.env.SEPOLIA_RPC_URL ?? publicRpc;
  const client = readClient(rpc);
  if (await client.getChainId() !== chain.id) throw new Error('Expected Ethereum Sepolia.');
  let account;
  if (live) {
    const key = process.env.BASISBOND_AGENT_KEY ?? '';
    if (!/^(0x)?[0-9a-f]{64}$/i.test(key)) throw new Error('Set a dedicated BASISBOND_AGENT_KEY.');
    account = privateKeyToAccount(`0x${key.replace(/^0x/i, '')}`);
  }

  const market = { address, abi: artifact.abi };
  const block = await client.getBlock();
  const quote = await readQuote(client, block.number).catch(() => null);
  const now = block.timestamp;
  const args = id ? [id] : [0n, limit];
  const result = await client.readContract({
    ...market, functionName: id ? 'getListing' : 'getListings', args, blockNumber: block.number,
  });
  const context = { now, quote, account: account?.address, policy };
  const evaluations = (id ? [result] : result).map((listing) => evaluateListing(listing, context));
  const selected = chooseListing(evaluations);
  const decision = { chainId: chain.id, market: address, block: block.number, quote, policy, selectedId: selected?.id ?? null, evaluations };
  if (!live || !selected) { emit(decision); return; }

  const buyer = createWalletClient({ chain, account, transport: http(rpc) });
  if (await buyer.getChainId() !== chain.id) throw new Error('The write RPC must point to Ethereum Sepolia.');
  const freshBlock = await client.getBlock();
  const fresh = await client.readContract({ ...market, functionName: 'getListing', args: [selected.id], blockNumber: freshBlock.number });
  const freshQuote = await readQuote(client, freshBlock.number).catch(() => null);
  const checked = evaluateListing(fresh, { ...context, now: freshBlock.timestamp, quote: freshQuote });
  if (checked.decision !== 'eligible') {
    emit({ ...decision, submitted: false, recheck: checked });
    return;
  }
  const buy = { ...market, account, functionName: 'buy', args: [fresh.id], value: fresh.premium };
  const [{ request }, gasEstimate, fees] = await Promise.all([
    client.simulateContract(buy),
    client.estimateContractGas(buy),
    client.estimateFeesPerGas(),
  ]);
  const gas = gasEstimate * 12n / 10n;
  const maximumCost = fresh.premium + gas * fees.maxFeePerGas;
  if (maximumCost > maxTotal) {
    emit({ ...decision, submitted: false, reason: 'Premium plus maximum gas exceeds --max-total', maximumCost, maxTotal });
    return;
  }
  const hash = await buyer.writeContract({ ...request, ...fees, gas });
  console.error(`Submitted: ${explorer}/tx/${hash}`);
  let replacement;
  const receipt = await client.waitForTransactionReceipt({
    hash, timeout: 90_000, onReplaced: ({ reason }) => { replacement = reason; },
  });
  if (replacement && replacement !== 'repriced') {
    emit({ ...decision, submitted: true, transactionHash: receipt.transactionHash, status: replacement, maximumCost, maxTotal });
    process.exitCode = 1;
    return;
  }
  emit({ ...decision, submitted: true, transactionHash: receipt.transactionHash, status: receipt.status, maximumCost, maxTotal });
  if (receipt.status !== 'success') process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(error.shortMessage ?? error.message);
  process.exitCode = 1;
}
