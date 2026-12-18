import { ethers, network } from "hardhat";

/** Deterministic deployment proxy, at the same address on every chain: anyone can call it, the result depends only on salt and code. */
export const FACTORY = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const METAMASK_DELEGATE = "0x63c0c19a282a1b52b07dd5a65b58948a07dae32b";
export const SALT = ethers.ZeroHash;

export async function plan(owner: string) {
  const factory = await ethers.getContractFactory("OwnerBatchTransfer");
  const { data } = await factory.getDeployTransaction(ethers.getAddress(owner), METAMASK_DELEGATE);
  return { initCode: data, address: ethers.getCreate2Address(FACTORY, SALT, ethers.keccak256(data)) };
}

export async function deploy(owner: string) {
  if (ethers.getAddress(owner) === ethers.ZeroAddress) throw new Error("OWNER is the zero address");
  const { initCode, address } = await plan(owner);
  if ((await ethers.provider.getCode(FACTORY)) === "0x") throw new Error("This chain has no deployment factory");
  if ((await ethers.provider.getCode(address)) === "0x") {
    const [sender] = await ethers.getSigners();
    const tx = await sender.sendTransaction({ to: FACTORY, data: ethers.concat([SALT, initCode]) });
    await tx.wait();
  }
  const contract = await ethers.getContractAt("OwnerBatchTransfer", address);
  if ((await ethers.provider.getCode(address)) === "0x" || (await contract.owner()) !== ethers.getAddress(owner)) throw new Error("Deployment failed");
  return contract;
}

async function main() {
  const owner = process.env.OWNER;
  if (!owner || !ethers.isAddress(owner)) throw new Error("Set OWNER to the address that may stop and rescue");
  const { address } = await plan(owner);
  console.log(`Network ${network.name}\nOwner   ${owner}\nAddress ${address}`);
  if (process.env.CONFIRM !== "yes") {
    console.log("Nothing sent. Run again with CONFIRM=yes to deploy.");
    return;
  }
  await deploy(owner);
  console.log("Deployed.");
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
