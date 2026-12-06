import { mkdir, readFile, writeFile } from 'node:fs/promises';
import solc from 'solc';

const files = ['BasisBond.sol', 'TestFeed.sol'];
const sources = Object.fromEntries(await Promise.all(files.map(async (file) => [
  file, { content: await readFile(new URL(`../contracts/${file}`, import.meta.url), 'utf8') },
])));
const settings = {
  optimizer: { enabled: true, runs: 200 },
  evmVersion: 'cancun',
  outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
};
const output = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources, settings })));
for (const diagnostic of output.errors ?? []) {
  console.error(diagnostic.formattedMessage);
}
if (output.errors?.some(({ severity }) => severity === 'error')) process.exit(1);
const folder = new URL('../generated/', import.meta.url);
await mkdir(folder, { recursive: true });
for (const file of files) {
  const name = file.replace('.sol', '');
  const { abi, evm } = output.contracts[file][name];
  await writeFile(new URL(`${name}.json`, folder), JSON.stringify({ abi, bytecode: `0x${evm.bytecode.object}` }));
}
