/**
 * Compile contracts/FlexEscrow.sol into contracts/FlexEscrow.json (ABI + bytecode), which the app deploys and calls.
 * Run: npm run contract:build
 */
import { writeFileSync } from "node:fs";
import { compileSolidity, EVM_VERSION, solcVersion } from "../src/lib/hedera/solc";

const c = compileSolidity({ "FlexEscrow.sol": "contracts/FlexEscrow.sol" }).FlexEscrow;
writeFileSync("contracts/FlexEscrow.json", JSON.stringify({ contractName: "FlexEscrow", compiler: `solc ${solcVersion()}`, evmVersion: EVM_VERSION, abi: c.abi, bytecode: c.bytecode }, null, 2) + "\n");
console.log(`contracts/FlexEscrow.json written (${(c.bytecode.length - 2) / 2} bytes, solc ${solcVersion()}, evm ${EVM_VERSION})`);
