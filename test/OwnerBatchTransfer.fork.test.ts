import { expect } from "chai";
import { ethers, network } from "hardhat";

import { deploy, FACTORY, plan, SALT } from "../scripts/ownerbatchtransfer-deploy";

/** Mainnet fork with the real transfer validator. Skipped without ETH_MAINNET_RPC or ALCHEMY_API_KEY. */
const ALCHEMY_KEY = process.env.ALCHEMY_API_KEY;
const RPC = process.env.ETH_MAINNET_RPC || (ALCHEMY_KEY ? `https://eth-mainnet.g.alchemy.com/v2/${ALCHEMY_KEY}` : "");

const KODA = "0xE012Baf811CF9c05c408e879C399960D1f305903";
const EXPANDED = "0x790B2cF29Ed4F310bf7641f013C65D4560d28371";
const OTHERDEED = "0x34d85c9CDeB23FA97cb08333b511ac86E1C4E258";
const CONDUIT = "0x1E0049783F008A0085193E00003D00cd54003c71";
const VALIDATOR = "0x721C008fdff27BF06E7E123956E2Fe03B63342e3";
const METAMASK = "0x63c0c19a282a1b52b07dd5a65b58948a07dae32b";
const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
const LIST_OWNER = "0x7D79Bd0E4B3dC90665A3ed30Aa6C6c06c89D224E";
const LIST = 13;
const WHITELIST = 1;
const NOT_ALLOWED = "0xe1f1d02e";
const NFT = [
  "function ownerOf(uint256) view returns (address)",
  "function setApprovalForAll(address,bool)",
  "function transferFrom(address,address,uint256)",
];

const revertData = async (call: Promise<unknown>): Promise<string> => {
  try {
    await call;
    return "ok";
  } catch (error) {
    return JSON.stringify(error, Object.getOwnPropertyNames(error as object)).match(/0xe1f1d02e/)?.[0] ?? (error as Error).message;
  }
};

(RPC ? describe : describe.skip)("OwnerBatchTransfer on a mainnet fork", function () {
  this.timeout(600_000);

  const as = async (address: string) => {
    await network.provider.send("hardhat_impersonateAccount", [address]);
    await network.provider.send("hardhat_setBalance", [address, "0x8AC7230489E80000"]);
    return ethers.getSigner(address);
  };

  async function setup() {
    const [sender, friend, stranger, admin] = await ethers.getSigners();
    const batch = await ethers.deployContract("OwnerBatchTransfer", [admin.address, METAMASK]);
    const at = await batch.getAddress();
    const items = [[KODA, 1613], [KODA, 3511], [EXPANDED, 70958], [OTHERDEED, 1]].map(([collection, tokenId]) => ({ collection: collection as string, tokenId: tokenId as number }));
    for (const { collection, tokenId } of items) {
      const nft = new ethers.Contract(collection, NFT, ethers.provider);
      const holder = await as(await nft.ownerOf(tokenId));
      await (nft.connect(holder) as typeof nft).transferFrom(holder.address, sender.address, tokenId);
      await (nft.connect(sender) as typeof nft).setApprovalForAll(at, true);
      await (nft.connect(sender) as typeof nft).setApprovalForAll(CONDUIT, true);
    }
    return { sender, friend, stranger, admin, batch, at };
  }

  const allow = async (account: string) => {
    const validator = new ethers.Contract(VALIDATOR, ["function addAccountsToList(uint48,uint8,address[])"], await as(LIST_OWNER));
    await validator.addAccountsToList(LIST, WHITELIST, [account]);
  };
  const ownerOf = (collection: string, tokenId: number) => new ethers.Contract(collection, NFT, ethers.provider).ownerOf(tokenId);

  beforeEach(async () => {
    await network.provider.send("hardhat_reset", [{ forking: { jsonRpcUrl: RPC } }]);
  });
  after(async () => {
    await network.provider.send("hardhat_reset", []);
  });

  it("is refused for Kodas until the list allows it, then sends Kodas, Expanded deeds and Otherdeeds", async () => {
    const { sender, friend, batch, at } = await setup();
    expect(await revertData(batch.connect(sender).send.staticCall(KODA, friend.address, [1613, 3511]))).to.equal(NOT_ALLOWED);

    await allow(at);
    const receipt = await (await batch.connect(sender).send(KODA, friend.address, [1613, 3511])).wait();
    await batch.connect(sender).send(EXPANDED, friend.address, [70958]);
    await batch.connect(sender).send(OTHERDEED, friend.address, [1]);
    for (const [collection, id] of [[KODA, 1613], [KODA, 3511], [EXPANDED, 70958], [OTHERDEED, 1]] as const) expect(await ownerOf(collection, id)).to.equal(friend.address);
    console.log(`      2 Kodas: ${receipt!.gasUsed} gas`);
  });

  it("once allowed, still moves nothing for a stranger and leaves the OpenSea conduit closed", async () => {
    const { sender, stranger, batch, at } = await setup();
    await allow(at);
    await expect(batch.connect(stranger).send(KODA, stranger.address, [1613])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    const koda = new ethers.Contract(KODA, NFT, await as(CONDUIT));
    expect(await revertData(koda.transferFrom.staticCall(sender.address, stranger.address, 1613))).to.equal(NOT_ALLOWED);
    expect(await ownerOf(KODA, 1613)).to.equal(sender.address);
  });

  it("moves nothing any more once it is stopped, although the list still allows it", async () => {
    const { sender, friend, admin, batch, at } = await setup();
    await allow(at);
    await batch.connect(admin).stop();
    await expect(batch.connect(sender).send(KODA, friend.address, [1613])).to.be.revertedWithCustomError(batch, "ContractStopped");
  });

  it("gives back a Koda that was sent to the contract itself by mistake", async () => {
    const { sender, friend, admin, batch, at } = await setup();
    await allow(at);
    await (new ethers.Contract(KODA, NFT, sender)).transferFrom(sender.address, at, 1613);
    await expect(batch.connect(admin).rescue(KODA, admin.address, 3511)).to.be.revertedWithCustomError(batch, "NotStranded");
    await batch.connect(admin).rescue(KODA, friend.address, 1613);
    expect(await ownerOf(KODA, 1613)).to.equal(friend.address);
  });

  it("cannot be used to sell a Koda without royalty through a contract as recipient, as a direct transfer cannot", async () => {
    const { sender: seller, friend: buyer, batch, at } = await setup();
    await allow(at);
    const price = ethers.parseEther("1");
    const weth = new ethers.Contract(WETH, ["function deposit() payable", "function approve(address,uint256)", "function balanceOf(address) view returns (uint256)"], buyer);
    const sale = await (await ethers.deployContract("MockSettlement", [WETH, buyer.address, price])).getAddress();
    await weth.deposit({ value: price });
    await weth.approve(sale, price);

    const koda = new ethers.Contract(KODA, ["function safeTransferFrom(address,address,uint256)"], seller);
    await expect(koda.safeTransferFrom(seller.address, sale, 1613)).to.be.reverted;
    await expect(batch.connect(seller).send(KODA, sale, [1613])).to.be.reverted;
    expect(await weth.balanceOf(buyer.address)).to.equal(price);
    expect(await ownerOf(KODA, 1613)).to.equal(seller.address);
  });

  it("refuses a wallet with code the list does not know, as the list itself does", async () => {
    const { sender, friend, batch, at } = await setup();
    await allow(at);
    const koda = new ethers.Contract(KODA, NFT, sender);
    const wallet = await as(ethers.Wallet.createRandom().address);
    await koda.transferFrom(sender.address, wallet.address, 3511);
    await (koda.connect(wallet) as typeof koda).setApprovalForAll(at, true);
    const delegate = await (await ethers.deployContract("MockDelegate")).getAddress();
    await network.provider.send("hardhat_setCode", [wallet.address, "0xef0100" + delegate.slice(2)]);
    await expect((koda.connect(wallet) as typeof koda).transferFrom.staticCall(wallet.address, friend.address, 3511)).to.be.reverted;
    await expect(batch.connect(wallet).send.staticCall(KODA, friend.address, [3511])).to.be.revertedWithCustomError(batch, "NotWallet");
  });

  it("lands at the planned address with the named owner, whoever deploys it through the factory", async () => {
    const [deployer, , stranger, admin] = await ethers.getSigners();
    const { address, initCode } = await plan(admin.address);
    expect((await plan(stranger.address)).address).not.to.equal(address);

    await stranger.sendTransaction({ to: FACTORY, data: ethers.concat([SALT, initCode]) });
    const contract = await deploy(admin.address);
    expect(await contract.getAddress()).to.equal(address);
    expect(await contract.owner()).to.equal(admin.address);
    expect(await contract.walletDelegate()).to.equal(ethers.getAddress(METAMASK));
    for (const caller of [deployer, stranger]) await expect(contract.connect(caller).stop()).to.be.revertedWithCustomError(contract, "OwnableUnauthorizedAccount");
    await expect(stranger.sendTransaction({ to: FACTORY, data: ethers.concat([SALT, initCode]) })).to.be.reverted;
    await contract.connect(admin).stop();
  });

  it("serves a MetaMask smart account (EIP-7702), but no contract: those cannot pass a Koda on today and cannot through here", async () => {
    const { sender, friend, batch, at } = await setup();
    await allow(at);
    const koda = new ethers.Contract(KODA, NFT, sender);
    const smart = await as(ethers.Wallet.createRandom().address);
    await koda.transferFrom(sender.address, smart.address, 3511);
    await (koda.connect(smart) as typeof koda).setApprovalForAll(at, true);
    await network.provider.send("hardhat_setCode", [smart.address, "0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b"]);
    expect(await revertData(batch.connect(smart).send.staticCall(KODA, friend.address, [3511]))).to.equal("ok");

    const escrow = await ethers.deployContract("MockEscrow");
    await koda.transferFrom(sender.address, await escrow.getAddress(), 1613);
    await expect(escrow.sendDirectly(KODA, friend.address, 1613)).to.be.reverted;
    await expect(escrow.sendThrough(at, KODA, friend.address, 1613)).to.be.revertedWithCustomError(batch, "NotWallet");
  });
});
