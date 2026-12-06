import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { chain, oracle, publicRpc, readClient, readQuote, explorer } from '../protocol/config.mjs';

const artifact = JSON.parse(await readFile(new URL('../generated/BasisBond.json', import.meta.url), 'utf8'));
const input = process.env.BASISBOND_DEPLOYER_KEY ??
  (process.argv.includes('--stdin') ? readFileSync(0, 'utf8').trim() : '');
if (!/^(0x)?[0-9a-f]{64}$/i.test(input)) throw new Error('Provide a dedicated Sepolia signer.');
const account = privateKeyToAccount(`0x${input.replace(/^0x/i, '')}`);
const expected = process.env.EXPECTED_DEPLOYER;
if (expected && account.address.toLowerCase() !== expected.toLowerCase()) {
  throw new Error('The signer does not match EXPECTED_DEPLOYER.');
}
const rpc = process.env.SEPOLIA_RPC_URL ?? publicRpc;
const client = readClient(rpc);
if (await client.getChainId() !== chain.id) throw new Error('Expected Ethereum Sepolia.');
const quote = await readQuote(client);
const block = await client.getBlock();
if (quote.at > block.timestamp || block.timestamp - quote.at > 86400n) throw new Error('The Chainlink quote is stale.');
const wallet = createWalletClient({ chain, account, transport: http(rpc) });
if (await wallet.getChainId() !== chain.id) throw new Error('The write RPC must point to Ethereum Sepolia.');
const hash = await wallet.deployContract({ ...artifact, args: [oracle] });
console.log(`Deployment submitted: ${explorer}/tx/${hash}`);
const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 2 });
if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('Deployment reverted.');
const deployedOracle = await client.readContract({
  address: receipt.contractAddress, abi: artifact.abi, functionName: 'feed',
});
if (deployedOracle.toLowerCase() !== oracle.toLowerCase()) throw new Error('Unexpected oracle address.');
const manifest = { chainId: chain.id, address: receipt.contractAddress, block: Number(receipt.blockNumber), transactionHash: hash };
await writeFile(new URL('../deployments/sepolia.json', import.meta.url), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Market: ${explorer}/address/${manifest.address}`);
