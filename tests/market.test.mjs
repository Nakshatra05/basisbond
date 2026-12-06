import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createPublicClient, createTestClient, createWalletClient, http, parseEther } from 'viem';
import { foundry } from 'viem/chains';
import { evaluateListing, chooseListing } from '../protocol/policy.mjs';

const premium = parseEther('0.001');
const bond = parseEther('0.002');
const target = 2_500_00000000n;
const round = (1n << 64n) + 100n;

async function anvil(t) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const architecture = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const platform = `${process.platform}-${architecture}`;
  const binary = fileURLToPath(new URL(`../node_modules/@foundry-rs/anvil-${platform}/bin/anvil${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
  const child = spawn(binary, ['--port', String(port), '--hardfork', 'cancun', '--silent'], { stdio: 'ignore' });
  let startupError;
  child.on('error', (error) => { startupError = error; });
  t.after(async () => {
    if (child.pid && child.exitCode === null) {
      const closing = once(child, 'exit');
      child.kill();
      await closing;
    }
  });
  const transport = http(`http://127.0.0.1:${port}`, { retryCount: 0, timeout: 1000 });
  const publicClient = createPublicClient({ chain: foundry, transport, pollingInterval: 50 });
  const control = createTestClient({ chain: foundry, transport, mode: 'anvil' });
  const wallet = createWalletClient({ chain: foundry, transport });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (startupError) throw startupError;
    try {
      const accounts = await wallet.getAddresses();
      return { publicClient, control, wallet, accounts };
    } catch {
      await delay(100);
    }
  }
  throw new Error('Anvil failed to start.');
}

test('escrow lifecycle and oracle boundaries', { timeout: 45_000 }, async (t) => {
  const { publicClient, control, wallet, accounts } = await anvil(t);
  const [maker, taker, keeper, recipient] = accounts;
  const [marketArtifact, oracleArtifact] = await Promise.all(['BasisBond', 'TestFeed'].map(async (name) =>
    JSON.parse(await readFile(new URL(`../generated/${name}.json`, import.meta.url), 'utf8'))));
  async function deploy(artifact, args = []) {
    const hash = await wallet.deployContract({ ...artifact, args, account: maker });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.ok(receipt.contractAddress);
    return { address: receipt.contractAddress, abi: artifact.abi };
  }
  const feed = await deploy(oracleArtifact);
  const contract = await deploy(marketArtifact, [feed.address]);
  async function write(details, functionName, args, account, value) {
    const { request } = await publicClient.simulateContract({ ...details, functionName, args, account, value });
    const hash = await wallet.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, 'success');
    return receipt;
  }
  const read = (functionName, args) => publicClient.readContract({ ...contract, functionName, args });
  const time = async () => (await publicClient.getBlock()).timestamp;
  async function advance(timestamp) {
    await control.setNextBlockTimestamp({ timestamp });
    await control.mine({ blocks: 1 });
  }
  const origin = await time();
  await write(feed, 'put', [round, target, origin], maker);

  await t.test('open listings enforce collateral, exact premium, and a single external buyer', async () => {
    const maturity = (await time()) + 1200n;
    await assert.rejects(write(contract, 'list', [true, target, maturity, premium], maker, premium - 1n), /InvalidTerms/);
    await write(contract, 'list', [true, target, maturity, premium], maker, bond);
    await assert.rejects(write(contract, 'buy', [1n], maker, premium), /Unauthorized/);
    await assert.rejects(write(contract, 'buy', [1n], taker, premium - 1n), /WrongValue/);
    await write(contract, 'buy', [1n], taker, premium);
    await assert.rejects(write(contract, 'buy', [1n], keeper, premium), /InvalidState/);
    await assert.rejects(write(contract, 'cancel', [1n], maker), /InvalidState/);
    await assert.rejects(write(contract, 'settle', [1n, round + 1n], keeper), /TooEarly/);
    assert.equal((await read('getActivity', [taker, 0n, 9n]))[1], 1n);
    assert.equal(await publicClient.getBalance({ address: contract.address }), premium + bond);
  });

  await t.test('the first valid round is canonical, with an inclusive hit and an exact claim', async () => {
    const { maturity } = await read('getListing', [1n]);
    await advance(maturity);
    await write(feed, 'put', [round + 1n, target, maturity], maker);
    await write(feed, 'put', [round + 2n, target - 1n, maturity], maker);
    await assert.rejects(write(contract, 'settle', [1n, round + 2n], keeper), /InvalidRound/);
    await write(contract, 'settle', [1n, round + 1n], keeper);
    const listed = await read('getListing', [1n]);
    assert.equal(listed.status, 2);
    assert.equal(listed.settlementRound, round + 1n);
    const recipientBefore = await publicClient.getBalance({ address: recipient });
    assert.equal(await read('claimable', [maker]), premium + bond);
    await write(contract, 'claim', [recipient], maker);
    assert.equal(await publicClient.getBalance({ address: recipient }) - recipientBefore, premium + bond);
    assert.equal(await read('claimable', [maker]), 0n);
    await assert.rejects(write(contract, 'claim', [recipient], maker), /EmptyClaim/);
  });

  await t.test('miss credits the buyer, and elapsed proof windows credit both deposits', async () => {
    const maturity = (await time()) + 1200n;
    await write(contract, 'list', [false, target, maturity, premium], maker, bond);
    await write(contract, 'list', [true, target, maturity, premium], maker, bond);
    await write(contract, 'buy', [2n], taker, premium);
    await write(contract, 'buy', [3n], taker, premium);
    await assert.rejects(write(contract, 'voidStale', [3n], keeper), /TooEarly/);
    await advance(maturity);
    await write(feed, 'put', [round + 3n, target + 1n, maturity], maker);
    await write(contract, 'settle', [2n, round + 3n], keeper);
    assert.equal((await read('getListing', [2n])).status, 3);
    await advance(maturity + 172800n);
    await assert.rejects(write(contract, 'settle', [3n, round + 3n], keeper), /WindowClosed/);
    await write(contract, 'voidStale', [3n], keeper);
    assert.equal((await read('getListing', [3n])).status, 4);
    assert.equal(await read('claimable', [taker]), bond + 2n * premium);
    assert.equal(await read('claimable', [maker]), bond);
  });

  await t.test('expired unfilled listings return maker collateral and reads paginate', async () => {
    const now = await time();
    await assert.rejects(write(contract, 'list', [true, target, now + 1200n, premium], maker, bond), /InvalidRound/);
    await write(feed, 'put', [round + 4n, target, now], maker);
    await write(contract, 'list', [true, target, now + 1200n, premium], maker, bond);
    await assert.rejects(write(contract, 'cancel', [4n], keeper), /Unauthorized/);
    await advance(now + 900n);
    await assert.rejects(write(contract, 'buy', [4n], taker, premium), /WindowClosed/);
    await write(contract, 'cancel', [4n], keeper);
    assert.equal((await read('getListing', [4n])).status, 5);
    assert.equal(await read('claimable', [maker]), 2n * bond);
    assert.deepEqual((await read('getListings', [0n, 2n])).map(({ id }) => id), [4n, 3n]);
    assert.deepEqual((await read('getActivity', [maker, 2n, 2n]))[0].map(({ id }) => id), [2n, 1n]);
    assert.equal(await publicClient.getBalance({ address: contract.address }), 3n * bond + 2n * premium);
  });
});

test('agent checks complete policy and ranks eligible listings deterministically', () => {
  const context = {
    now: 10000n,
    quote: { price: target, at: 9900n },
    policy: { maxPremium: premium, minBondBps: 15000n, maxDistanceBps: 500n, maxQuoteAge: 600n, minBuyTime: 90n, direction: 'above' },
  };
  const listing = { id: 1n, bond, premium, target, maturity: 11000n, above: true, status: 0 };
  const first = evaluateListing(listing, context);
  const next = evaluateListing({ ...listing, id: 2n, bond: 2n * bond }, context);
  assert.equal(first.decision, 'eligible');
  assert.equal(chooseListing([first, next]).id, 2n);
  assert.deepEqual(evaluateListing({ ...listing, above: false }, { ...context, quote: null }).reasons,
    ['Direction is outside policy', 'A fresh oracle observation is required']);
  assert.equal(evaluateListing({ ...listing, target: target * 105n / 100n + 1n }, context).decision, 'skip');
  assert.equal(evaluateListing({ ...listing, maturity: 10300n }, context).decision, 'skip');
  assert.equal(evaluateListing({ ...listing, status: 1 }, context).decision, 'skip');
});
