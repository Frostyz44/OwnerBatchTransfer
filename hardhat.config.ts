import "@nomicfoundation/hardhat-toolbox";
import type { HardhatUserConfig } from "hardhat/config";

const { RPC_URL, PRIVATE_KEY } = process.env;

const config: HardhatUserConfig = {
  solidity: { version: "0.8.34", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  networks: RPC_URL ? { target: { url: RPC_URL, accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [] } } : {},
  paths: { sources: "./src", tests: "./test" },
};

export default config;
