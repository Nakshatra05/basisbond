<p align="center"><img src="public/mark.svg" width="72" height="72" alt="BasisBond mark"></p>

<h1 align="center">BasisBond</h1>

<p align="center"><strong>Trade forecasts with collateral.</strong></p>

<p align="center">
  <a href="https://basisbond.vercel.app">Website</a> ·
  <a href="https://basisbond.vercel.app/app">Market</a> ·
  <a href="#agent-operator-guide">Agent guide</a> ·
  <a href="./deployments/sepolia.json">Deployment receipt</a> ·
  <a href="https://repo.sourcify.dev/11155111/0x155e95b2375d90d545629768B7a89D8f08ce1822">Verified contract</a>
</p>

BasisBond is a permissionless market for single-fill ETH/USD forecasts. A maker publishes a threshold and deposits collateral. A buyer can fund the premium after inspecting the full terms. An immutable contract resolves the position against Chainlink and credits the winning party.

The public market runs on **Ethereum Sepolia** with test ETH. The web app reads Sepolia directly and sends transaction requests to the user's Ethereum wallet. An operator can run a separate deterministic buyer that evaluates the same market and applies explicit limits before signing.

<p align="center"><img src="docs/media/market.png" width="900" alt="BasisBond workspace showing a Chainlink ETH/USD quote, forecast cards, and onchain status"></p>

## Start here

1. Open the [market workspace](https://basisbond.vercel.app/app). Read a forecast's threshold, maturity, premium and bond. Its URL can be shared with anyone.
2. Use an injected Ethereum wallet or open the site in a wallet browser. Fund your Sepolia address with test ETH for the position and network fees.
3. Publish a forecast with a bond, or open a forecast created by a different wallet and choose **Fund**. The current quote and funding status come from Sepolia.
4. After maturity, open the forecast and select **Find oracle round and settle**. Anyone may submit the proof. Withdrawing the credited payout is a separate wallet transaction.
5. Use **My activity** for onchain records tied to the connected address. Open the transaction and contract links to inspect the corresponding data in Etherscan.

### Inspect the public release

| Evidence | Where to verify |
| --- | --- |
| Sepolia deployment | [Confirmed creation transaction](https://sepolia.etherscan.io/tx/0x0bd79b26a50340935f101fd62f06b1ec25ac5bef78e03de8279116414c0272f7) |
| Source matches deployed bytecode | [Sourcify exact creation and runtime match](https://repo.sourcify.dev/11155111/0x155e95b2375d90d545629768B7a89D8f08ce1822) |
| Forecast published with collateral | [Listing #1](https://basisbond.vercel.app/app?listing=1) · [Listing transaction](https://sepolia.etherscan.io/tx/0x7859f4dc7aa4431c460ce5ed8490c5a9278053a9b83e735f3418bf78519baf00) |
| Policy-approved funding from a separate testnet buyer | [Funding transaction](https://sepolia.etherscan.io/tx/0x054136376e12e024b270fa85a1f78bf25e56fa48f4b7857fc20d5a79fe02a1dd) |
| Hosted app's wallet flow through collateral return | [Listing #5](https://basisbond.vercel.app/app?listing=5) · [Publish](https://sepolia.etherscan.io/tx/0xc329564df7be2752fb8772bf15b0fe132751cc46a13e19ef3870b5acd0e63c10) · [Cancel](https://sepolia.etherscan.io/tx/0x31c96d62a4047e07eb6030b3be1a8c117b71878134f073f252b58c452a6d35be) · [Withdraw](https://sepolia.etherscan.io/tx/0xd0db66a045586edfaf8e55c92aa4daadcf557e2df8dd7f671fdcaec216567f78) |

These are transactions submitted during release verification from operator-controlled wallets. The funding run required a 2.5× bond, a maximum 0.00002 ETH premium, a 3% price-distance cap and a maximum total transaction cost of 0.00015 ETH.

## Market mechanics

A listing expresses **ETH/USD at or above X** or **ETH/USD at or below X** at maturity. The target, comparison, maturity, premium and bond are immutable once published. Both comparison operators include equality.

| Term | Contract rule |
| --- | --- |
| Listing | Minimum lead of 15 minutes, maximum of 7 days. Target is a positive USD amount with up to 8 decimals and a maximum of $1,000,000. |
| Collateral | Premium starts at 0.000001 Sepolia ETH. Maker bond must be at least the premium and at most 10 Sepolia ETH. |
| Funding | One buyer, exact premium, different address from the maker. Funding closes five minutes before maturity. |
| Hit | Maker is credited the bond plus premium. |
| Miss | Buyer is credited the premium plus maker bond. |
| Unfilled | Maker may cancel an open listing. Anyone may close an unfilled listing after the funding cutoff and return the bond to the maker's claimable balance. |
| Unresolved | At 48 hours after maturity, anyone may credit both parties their original deposits. |
| Withdrawal | The credited address authorizes a pull payment to a recipient it chooses. |

For a forecast with a **0.001 ETH** premium and **0.002 ETH** bond, settlement credits **0.003 ETH** to whichever party wins. The contract assesses zero protocol fees. The network independently charges gas for transactions.

### Oracle proof

The contract pins the [Chainlink ETH/USD proxy](https://sepolia.etherscan.io/address/0x694AA1769357215DE4FAC081bf1f309aDC325306). Publishing records the latest valid round and price at execution, with a 24-hour freshness limit. The resolver checks the proposed round and its immediate predecessor. The predecessor must precede maturity. The proposed round must be at or after maturity and within the next 24 hours. Both rounds must be valid and belong to the feed phase recorded at publication.

The web client uses binary search over the current phase to locate the round. A historical round ID can also be supplied directly. If historical data is unavailable, the feed changes phase, or no valid proof arrives before the 48-hour cutoff, either participant can initiate the same permissionless return of deposits. An ordinary low-activity feed can take time to publish the next round.

## Architecture

```mermaid
flowchart LR
  Browser["Public market · React / Vite"] -->|Read state| RPC["Ethereum Sepolia RPC"]
  Browser -->|Approve a write| Wallet["Browser wallet"]
  Wallet -->|Signed transaction| Contract["BasisBond · escrow"]
  Operator["Agent CLI"] -->|Read quote and listings| RPC
  Operator -->|Policy-approved signed funding| Contract
  RPC --> Contract
  RPC --> Oracle["Chainlink ETH/USD proxy"]
  Contract -->|Verify adjacent rounds| Oracle
  Contract --> Payout["Address-scoped payout balance"]
```

The Vercel deployment serves the site, app routes and a machine-readable [market descriptor](https://basisbond.vercel.app/.well-known/basisbond.json). Listings, holder activity and claimable balances are part of contract state. The app reads bounded pages of results from a single block and refreshes them periodically. Status filters apply to the page on screen. Optional RPC overrides support operator-selected infrastructure.

| Path | Role |
| --- | --- |
| [`contracts/BasisBond.sol`](./contracts/BasisBond.sol) | Escrow, oracle validation, activity index and withdrawal |
| [`deployments/sepolia.json`](./deployments/sepolia.json) | Chain ID, contract, deployment block and transaction hash |
| [`protocol/config.mjs`](./protocol/config.mjs) | Network config, feed reader, settlement round search and status labels |
| [`protocol/policy.mjs`](./protocol/policy.mjs) | Pure agent policy evaluation and ranking |
| [`scripts/agent.mjs`](./scripts/agent.mjs) | Read and fund commands, policy recheck and transaction limits |
| [`src/`](./src) | Responsive public site and market workspace |
| [`tests/market.test.mjs`](./tests/market.test.mjs) | EVM lifecycle and agent policy tests |

## Agent operator guide

The buyer is a deterministic, single-run agent. Each evaluation checks whether a listing is open, the funding window is long enough, its direction is allowed, the premium is under the cap, the collateral ratio meets the floor, and the target is within the configured distance from a fresh Chainlink quote. A signing run additionally excludes the signer's own listings.

In the web app, open a listing and select **Evaluate with agent policy** to inspect the same decision logic against current chain data. Adjust the premium, collateral and distance thresholds and see the decision update.

Among eligible listings the agent ranks highest bond ratio first, then lowest premium, then lowest listing ID. Output includes the observed block, price round, terms, each decision and its reasons. Policy and decision output encode integers as decimal strings.

Inspect the latest published listings with no credentials:

```sh
npm run --silent agent -- evaluate --limit 12 --max-premium 0.003 \
  --min-bond-bps 20000 --max-distance-bps 500 --direction either
```

Inspect a single forecast:

```sh
npm run --silent agent -- evaluate --id 1
```

To authorize one funding transaction, provide a dedicated testnet signer through `BASISBOND_AGENT_KEY` in the local process environment. The signer must have Sepolia test ETH. The required limits are explicit:

```sh
npm run --silent agent -- fund --id 1 --max-premium 0.003 \
  --min-bond-bps 20000 --max-distance-bps 500 --direction either --max-total 0.006
```

`--max-total` includes the premium and maximum network fee for that invocation. Before signing, the agent rereads the listing and quote, reevaluates the policy, simulates the call and bounds gas with the transaction's gas limit and maximum fee per gas. A concurrent buyer can fill the listing after the recheck, so the submitted transaction can revert and incur gas. For unattended operation, use a dedicated wallet with a separately limited test ETH balance and keep the output from each scheduled run. Calling `fund` without an ID chooses at most one listing from the requested page.

Useful flags:

| Option | Meaning |
| --- | --- |
| `--id` | Evaluate or fund one onchain listing. |
| `--limit` | Scan a bounded page of up to 24 recent listings. |
| `--max-quote-age` | Maximum oracle age in seconds. Defaults to 3,600. |
| `--min-buy-time` | Remaining seconds before the funding cutoff. Defaults to 90. |
| `--min-bond-bps` | Maker bond as a percentage of premium in basis points. A value of 20,000 requires 2× collateral. |
| `--max-distance-bps` | Absolute target-to-quote distance, rounded up in basis points. |

## Development

Prerequisites are Node.js **24.x**, npm, and a modern browser. An injected Ethereum wallet is required for browser writes. The repository includes a lockfile and pins the Solidity compiler.

```sh
npm ci
npm run dev
npm test
npm run build
```

`npm test` compiles the contracts, starts a disposable Anvil chain and checks collateral constraints, exact funding, activity paging, the first eligible oracle round, inclusive comparison, payout accounting, expiry and deterministic agent decisions. The test oracle is isolated to the local test process. The market and deployed site use the Chainlink proxy.

### Configure an independent deployment

1. Set `BASISBOND_DEPLOYER_KEY` in the local process environment and `EXPECTED_DEPLOYER` to the intended public address. Use a dedicated funded Sepolia key. The compiler targets Cancun and enables the optimizer at 200 runs.
2. Run `npm run deploy:chain`. It verifies the chain and oracle, submits deployment, checks the constructor result after confirmations, and writes the deployment receipt. The receipt contains public data only.
3. Import the GitHub repo into Vercel with the Vite preset, Node.js 24.x and the checked-in [settings](./vercel.json). Vercel serves `dist/` and rewrites market URLs back to the app entry.
4. Verify the market descriptor, compare its address to the deployment receipt, and load `/app` with no wallet. Then connect a dedicated Sepolia wallet to verify the write paths.

| Setting | Scope | Purpose |
| --- | --- | --- |
| `VITE_MARKET_ADDRESS` | Public frontend build | Override the versioned contract address. |
| `VITE_SEPOLIA_RPC_URL` | Public frontend build | Optional browser-accessible RPC endpoint. |
| `MARKET_ADDRESS` | Local agent | Override the versioned contract address. |
| `SEPOLIA_RPC_URL` | Local agent and deployer | Optional dedicated RPC endpoint. |
| `BASISBOND_DEPLOYER_KEY` | Local deployer process | Sepolia deployment signer. |
| `BASISBOND_AGENT_KEY` | Local agent process | Sepolia funding signer. |

The browser ships public settings. Keep signer material in local process secrets. The only supported chain in this release is Sepolia.

## Operations and trust model

- **Settlement authority.** The escrow has no owner role, upgrade hook or privileged settler. The contract enforces the configured feed address, round order and proof windows.
- **Price source.** Chainlink and the pinned proxy are external dependencies. Settlement correctness depends on the proxy reporting orderly valid timestamps and rounds. A feed phase transition or unavailable historical round can lead to refunds.
- **Availability.** Public RPCs are rate-limited and depend on their operators. Configure a dedicated browser-safe endpoint for heavier traffic. Users can read the contract and submit transactions with other Ethereum clients during a site outage.
- **Monitoring.** Inspect `Listed`, `Filled`, `Resolved` and `Claimed` events for market activity. A keeper can use the public contract methods once a proof is available. Testnet operators should check the quote timestamp and the transaction receipt status as part of release verification.
- **Funds and assurance.** This release is tested on Sepolia and the Solidity has no independent audit. Mainnet support would require separate deployment, independent review, operational monitoring and analysis of the market structure.

## Origins and credits

The idea of making a forecast publisher post collateral was inspired by [CallWise](https://github.com/RomarioKavin1/callwise). BasisBond uses a fresh implementation of public, single-fill threshold listings with direct funding and permissionless adjacent-round settlement. Its libraries, fonts and icon set retain their upstream licenses.

See [AI assistance](./AI_USAGE.md) for implementation and verification attribution. BasisBond is distributed under the [MIT License](./LICENSE).
