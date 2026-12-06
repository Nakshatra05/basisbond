import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import deployment from './deployments/sepolia.json' with { type: 'json' };
import { marketAddress, oracle } from './protocol/config.mjs';

function discovery(address) {
  const repo = 'https://github.com/Nakshatra05/basisbond';
  return {
    name: 'basisbond-discovery',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '.well-known/basisbond.json',
        source: JSON.stringify({
          name: 'BasisBond',
          version: 1,
          chainId: deployment.chainId,
          market: address,
          priceFeed: oracle,
          source: repo,
          agentGuide: `${repo}#agent-operator-guide`,
          browser: '/app',
        }, null, 2),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  return {
    plugins: [react(), discovery(marketAddress(env.VITE_MARKET_ADDRESS || deployment.address))],
    build: { target: 'es2022' },
  };
});
