import { expect } from "chai";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, network } from "hardhat";

const METAMASK = "0x63c0c19a282a1b52b07dd5a65b58948a07dae32b";
const deploy = (admin: HardhatEthersSigner) => ethers.deployContract("OwnerBatchTransfer", [admin.address, METAMASK]);
const deployFor = async (admin: HardhatEthersSigner, multisig: any) => {
  const batch = await deploy(admin);
  await multisig.set(await batch.getAddress(), false);
  await batch.connect(admin).transferOwnership(await multisig.getAddress());
  await multisig.accept();
  return batch;
};

describe("OwnerBatchTransfer", () => {
  async function setup(extra: string[] = []) {
    const [owner, friend, stranger, admin] = await ethers.getSigners();
    const koda = await ethers.deployContract("MockNFT");
    const deed = await ethers.deployContract("MockNFT");
    const more = await Promise.all(extra.map((name) => ethers.deployContract(name)));
    const batch = await deploy(admin);
    for (const id of [1, 2, 3]) await koda.mint(owner.address, id);
    await deed.mint(owner.address, 7);
    const at = await batch.getAddress();
    await koda.connect(owner).setApprovalForAll(at, true);
    await deed.connect(owner).setApprovalForAll(at, true);
    return { owner, friend, stranger, admin, batch, koda, deed, at, more: more as any[] };
  }

  it("sends several tokens of any collection to one address in one call", async () => {
    const { owner, friend, batch, koda, deed } = await setup();
    await batch.connect(owner).send(koda, friend.address, [1, 2]);
    await batch.connect(owner).send(deed, friend.address, [7]);

    expect(await koda.ownerOf(1)).to.equal(friend.address);
    expect(await koda.ownerOf(2)).to.equal(friend.address);
    expect(await deed.ownerOf(7)).to.equal(friend.address);
    expect(await koda.ownerOf(3)).to.equal(owner.address);
  });

  it("never lets anyone else use the owner's approval", async () => {
    const { owner, stranger, batch, koda } = await setup();
    await expect(batch.connect(stranger).send(koda, stranger.address, [1]))
      .to.be.revertedWithCustomError(batch, "NotTokenOwner").withArgs(1);
    expect(await koda.ownerOf(1)).to.equal(owner.address);
  });

  it("holds even for a collection that does not check the sender against the owner", async () => {
    const { owner, stranger, batch, at, more: [careless] } = await setup(["MockCarelessNFT"]);
    await careless.mint(owner.address, 5);
    await careless.connect(owner).setApprovalForAll(at, true);

    await expect(batch.connect(stranger).send(careless, stranger.address, [5])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    expect(await careless.ownerOf(5)).to.equal(owner.address);
  });

  it("gives a receiver called in the middle of a batch no way to take more", async () => {
    const { owner, batch, koda } = await setup();
    const thief = await ethers.deployContract("MockThievingReceiver", [3]);
    await batch.connect(owner).send(koda, await thief.getAddress(), [1]);

    expect(await thief.stole()).to.equal(false);
    expect(await koda.ownerOf(1)).to.equal(await thief.getAddress());
    expect(await koda.ownerOf(3)).to.equal(owner.address);
  });

  it("sends all or nothing", async () => {
    const { owner, friend, stranger, batch, koda } = await setup();
    await koda.mint(stranger.address, 9);
    await expect(batch.connect(owner).send(koda, friend.address, [1, 9])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    expect(await koda.ownerOf(1)).to.equal(owner.address);
  });

  it("refuses the same token twice, a missing approval, the zero address, a receiver that takes no tokens and an address without code", async () => {
    const { owner, friend, stranger, batch, koda, deed, at } = await setup();
    const none = await ethers.deployContract("MockNoReceiver");
    await expect(batch.connect(owner).send(koda, friend.address, [1, 1])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    await expect(batch.connect(owner).send(koda, ethers.ZeroAddress, [1])).to.be.revertedWithCustomError(batch, "ZeroRecipient");
    await expect(batch.connect(owner).send(koda, await none.getAddress(), [1])).to.be.revertedWithCustomError(koda, "ERC721InvalidReceiver");
    await expect(batch.connect(owner).send(stranger.address, friend.address, [1])).to.be.reverted;
    await deed.connect(owner).setApprovalForAll(at, false);
    await expect(batch.connect(owner).send(deed, friend.address, [7])).to.be.revertedWithCustomError(deed, "ERC721InsufficientApproval");
  });

  it("refuses a phishing contract the owner was talked into calling", async () => {
    const { owner, stranger, batch, koda, at } = await setup();
    const phishing = await ethers.deployContract("MockPhishing");
    await expect(phishing.connect(owner).claim(at, koda, stranger.address, 1)).to.be.revertedWithCustomError(batch, "NotWallet");
    expect(await koda.ownerOf(1)).to.equal(owner.address);
  });

  it("passes nothing on for a contract, neither a deployed one nor one in its constructor", async () => {
    const { owner, friend, batch, koda, at } = await setup();
    const escrow = await ethers.deployContract("MockEscrow");
    await koda.connect(owner).transferFrom(owner.address, await escrow.getAddress(), 1);
    await expect(escrow.sendThrough(at, await koda.getAddress(), friend.address, 1)).to.be.revertedWithCustomError(batch, "NotWallet");

    const next = ethers.getCreateAddress({ from: friend.address, nonce: await friend.getNonce() });
    await koda.connect(owner).transferFrom(owner.address, next, 2);
    await expect(ethers.deployContract("MockEscrowAtBirth", [at, await koda.getAddress(), friend.address, 2], friend)).to.be.revertedWithCustomError(batch, "NotWallet");
    expect(await koda.ownerOf(2)).to.equal(next);
  });

  it("gives a fake collection no way to a real token, whoever calls it", async () => {
    const { owner, stranger, batch, koda, at } = await setup();
    const evil = await ethers.deployContract("MockEvilCollection", [at, await koda.getAddress(), owner.address, 3]);
    await batch.connect(stranger).send(evil, stranger.address, [1]);
    await batch.connect(owner).send(evil, stranger.address, [1, 2]);

    expect(await evil.attempts()).to.equal(9);
    expect(await evil.successes()).to.equal(0);
    expect(await koda.ownerOf(3)).to.equal(owner.address);
  });

  it("serves a wallet without code or with the one known wallet code, and no other", async () => {
    const { owner, friend, batch, koda } = await setup();
    const unknown = await (await ethers.deployContract("MockDelegate")).getAddress();
    const set = (code: string) => network.provider.send("hardhat_setCode", [owner.address, code]);
    try {
      for (const code of ["0xef0100" + unknown.slice(2), "0x00", "0x60006000fd"]) {
        await set(code);
        await expect(batch.connect(owner).send.staticCall(koda, friend.address, [1])).to.be.revertedWithCustomError(batch, "NotWallet");
      }
      await set("0xef0100" + METAMASK.slice(2));
      await batch.connect(owner).send.staticCall(koda, friend.address, [1]);
    } finally {
      await set("0x");
    }
    await batch.connect(owner).send(koda, friend.address, [1]);
    expect(await koda.ownerOf(1)).to.equal(friend.address);
  });

  it("leaves a sold token with its buyer, also when both gave their approval", async () => {
    const { owner, friend, batch, koda, at } = await setup();
    await koda.connect(friend).setApprovalForAll(at, true);
    await koda.connect(owner).transferFrom(owner.address, friend.address, 1);

    await expect(batch.connect(owner).send(koda, owner.address, [1])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    expect(await koda.ownerOf(1)).to.equal(friend.address);
  });

  it("works for the owner only, not for an operator the owner approved on the collection", async () => {
    const { owner, stranger, batch, koda } = await setup();
    await koda.connect(owner).setApprovalForAll(stranger.address, true);
    await expect(batch.connect(stranger).send(koda, stranger.address, [1])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
  });

  it("stops at once when the approval is taken back", async () => {
    const { owner, friend, batch, koda, at } = await setup();
    await koda.connect(owner).setApprovalForAll(at, false);
    await expect(batch.connect(owner).send(koda, friend.address, [1])).to.be.revertedWithCustomError(koda, "ERC721InsufficientApproval");
  });

  it("works with the approval of one token and then reaches no other", async () => {
    const { owner, friend, batch, koda, at } = await setup();
    await koda.connect(owner).setApprovalForAll(at, false);
    await koda.connect(owner).approve(at, 1);
    await batch.connect(owner).send(koda, friend.address, [1]);

    expect(await koda.getApproved(1)).to.equal(ethers.ZeroAddress);
    await expect(batch.connect(owner).send(koda, friend.address, [2])).to.be.revertedWithCustomError(koda, "ERC721InsufficientApproval");
    await expect(batch.connect(friend).send(koda, owner.address, [1])).to.be.revertedWithCustomError(koda, "ERC721InsufficientApproval");
  });

  it("moves no coins, even with an allowance", async () => {
    const { owner, stranger, batch, at, more: [coin] } = await setup(["MockCoin"]);
    await coin.mint(owner.address, 1000);
    await coin.connect(owner).approve(at, ethers.MaxUint256);

    for (const caller of [owner, stranger]) await expect(batch.connect(caller).send(coin, stranger.address, [1000])).to.be.reverted;
    expect(await coin.balanceOf(owner.address)).to.equal(1000);
  });

  it("never holds a token itself", async () => {
    const { owner, batch, koda, at } = await setup();
    await expect(batch.connect(owner).send(koda, at, [1])).to.be.revertedWithCustomError(koda, "ERC721InvalidReceiver");
    await expect(koda.connect(owner)["safeTransferFrom(address,address,uint256)"](owner.address, at, 1)).to.be.revertedWithCustomError(koda, "ERC721InvalidReceiver");
  });

  it("does nothing for an empty list and sends 100 tokens in one block", async () => {
    const { owner, friend, batch, koda } = await setup();
    await batch.connect(owner).send(koda, friend.address, []);
    const ids = Array.from({ length: 100 }, (_, i) => 100 + i);
    for (const id of ids) await koda.mint(owner.address, id);
    const receipt = await (await batch.connect(owner).send(koda, friend.address, ids)).wait();

    expect(await koda.balanceOf(friend.address)).to.equal(100);
    expect(receipt!.gasUsed).to.be.lessThan(16_000_000n);
  });

  it("is stopped by the admin for good: every approval is worthless from then on", async () => {
    const { owner, friend, stranger, admin, batch, koda, deed, at } = await setup();
    await batch.connect(owner).send(koda, friend.address, [1]);
    await expect(batch.connect(admin).stop()).to.emit(batch, "Stopped");
    expect(await batch.stopped()).to.equal(true);

    for (const caller of [owner, friend, stranger, admin]) {
      for (const [nft, ids] of [[koda, [2]], [koda, [2, 3]], [deed, [7]], [koda, []]] as const) {
        await expect(batch.connect(caller).send(nft, stranger.address, [...ids])).to.be.revertedWithCustomError(batch, "ContractStopped");
      }
    }
    await koda.connect(owner).setApprovalForAll(at, true);
    await expect(batch.connect(owner).send(koda, friend.address, [2])).to.be.revertedWithCustomError(batch, "ContractStopped");

    await batch.connect(admin).stop();
    expect(await batch.stopped()).to.equal(true);
    await koda.connect(owner).transferFrom(owner.address, friend.address, 2);
    expect(await koda.ownerOf(2)).to.equal(friend.address);
  });

  it("gives back a token that was sent to the contract by mistake, also after a stop, and only through the admin", async () => {
    const { owner, stranger, admin, batch, koda, at } = await setup();
    for (const id of [1, 2]) await koda.connect(owner).transferFrom(owner.address, at, id);

    for (const caller of [owner, stranger]) {
      await expect(batch.connect(caller).rescue(koda, caller.address, 1)).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
      await expect(batch.connect(caller).send(koda, caller.address, [1])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    }
    await expect(batch.connect(admin).rescue(koda, owner.address, 1)).to.emit(batch, "Rescued").withArgs(await koda.getAddress(), 1, owner.address);
    expect(await koda.ownerOf(1)).to.equal(owner.address);

    await expect(batch.connect(admin).rescue(koda, ethers.ZeroAddress, 2)).to.be.revertedWithCustomError(batch, "ZeroRecipient");
    await batch.connect(admin).stop();
    await batch.connect(admin).rescue(koda, owner.address, 2);
    expect(await koda.ownerOf(2)).to.equal(owner.address);
  });

  it("never lets a rescue touch a token of somebody else, whatever was approved and whatever the collection checks", async () => {
    const { owner, admin, batch, koda, deed, at } = await setup();
    const careless = await ethers.deployContract("MockCarelessNFT");
    await careless.mint(owner.address, 5);
    await careless.connect(owner).setApprovalForAll(at, true);

    for (const [nft, id] of [[koda, 1], [deed, 7], [careless, 5]] as const) {
      await expect(batch.connect(admin).rescue(nft, admin.address, id)).to.be.revertedWithCustomError(batch, "NotStranded").withArgs(id);
    }
    await batch.connect(admin).stop();
    await expect(batch.connect(admin).rescue(koda, admin.address, 1)).to.be.revertedWithCustomError(batch, "NotStranded");
    expect(await koda.ownerOf(1)).to.equal(owner.address);
    expect(await careless.ownerOf(5)).to.equal(owner.address);
  });

  it("gives back ETH that was forced onto it, also after a stop, and only through the owner", async () => {
    const { owner, stranger, admin, batch, at } = await setup();
    await ethers.deployContract("MockForcedEth", [at], { value: 5n });
    for (const caller of [owner, stranger]) await expect(batch.connect(caller).rescueETH(caller.address)).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    await expect(batch.connect(admin).rescueETH(ethers.ZeroAddress)).to.be.revertedWithCustomError(batch, "ZeroRecipient");
    await expect(batch.connect(admin).rescueETH(await (await ethers.deployContract("MockNoReceiver")).getAddress())).to.be.revertedWithCustomError(batch, "ETHNotSent");
    expect(await ethers.provider.getBalance(at)).to.equal(5n);

    await batch.connect(admin).stop();
    await expect(batch.connect(admin).rescueETH(owner.address)).to.changeEtherBalances([at, owner], [-5n, 5n]);
  });

  it("gives back coins sent to it by mistake and leaves the coins of a user alone, whatever was approved", async () => {
    const { owner, stranger, admin, batch, at, more: [coin] } = await setup(["MockCoin"]);
    const token = await coin.getAddress();
    await coin.mint(at, 40);
    await coin.mint(owner.address, 1000);
    await coin.connect(owner).approve(at, ethers.MaxUint256);
    for (const caller of [owner, stranger]) await expect(batch.connect(caller).rescueERC20(token, caller.address)).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    await expect(batch.connect(admin).rescueERC20(token, ethers.ZeroAddress)).to.be.revertedWithCustomError(batch, "ZeroRecipient");

    await expect(batch.connect(admin).rescueERC20(token, stranger.address)).to.emit(batch, "RescuedERC20").withArgs(token, stranger.address, 40);
    await batch.connect(admin).rescueERC20(token, admin.address);
    await coin.mint(at, 7);
    await batch.connect(admin).stop();
    await batch.connect(admin).rescueERC20(token, stranger.address);
    expect(await coin.balanceOf(stranger.address)).to.equal(47);
    expect(await coin.balanceOf(admin.address)).to.equal(0);
    expect(await coin.balanceOf(owner.address)).to.equal(1000);
  });

  it("gives the owner no way to a user's NFT through the coin rescue", async () => {
    const { owner, admin, batch, koda, deed } = await setup();
    for (const nft of [koda, deed]) await expect(batch.connect(admin).rescueERC20(nft, admin.address)).to.be.reverted;
    for (const id of [1, 2, 3]) expect(await koda.ownerOf(id)).to.equal(owner.address);
  });

  it("keeps nothing for itself: after a batch every token is with the recipient", async () => {
    const { owner, friend, batch, koda, deed, at } = await setup();
    await batch.connect(owner).send(koda, friend.address, [1, 2, 3]);
    await batch.connect(owner).send(deed, friend.address, [7]);
    expect(await koda.balanceOf(at)).to.equal(0);
    expect(await deed.balanceOf(at)).to.equal(0);
    expect(await koda.balanceOf(friend.address)).to.equal(3);
  });

  it("works with a multisig as admin", async () => {
    const { owner, admin, koda } = await setup();
    const multisig = await ethers.deployContract("MockMultisig");
    const batch = await deployFor(admin, multisig);
    const at = await batch.getAddress();
    await multisig.set(at, false);
    await koda.connect(owner).transferFrom(owner.address, at, 1);
    await multisig.rescue(koda, owner.address, 1);
    expect(await koda.ownerOf(1)).to.equal(owner.address);
    await multisig.stop();
    expect(await batch.stopped()).to.equal(true);
  });

  it("finishes a running batch when the stop comes in the middle of it, and takes no further one", async () => {
    const { owner, admin, koda } = await setup();
    const multisig = await ethers.deployContract("MockMultisig");
    const batch = await deployFor(admin, multisig);
    await multisig.set(await batch.getAddress(), true);
    await koda.connect(owner).setApprovalForAll(await batch.getAddress(), true);
    await batch.connect(owner).send(koda, await multisig.getAddress(), [1, 2]);

    expect(await koda.balanceOf(await multisig.getAddress())).to.equal(2);
    await expect(batch.connect(owner).send(koda, await multisig.getAddress(), [3])).to.be.revertedWithCustomError(batch, "ContractStopped");
  });

  it("loses nothing when the recipient sends tokens back in the middle of a batch", async () => {
    const { owner, batch, koda, at } = await setup();
    const returning = await ethers.deployContract("MockReturningReceiver");
    await batch.connect(owner).send(koda, await returning.getAddress(), [1, 2, 1]);
    for (const id of [1, 2, 3]) expect(await koda.ownerOf(id)).to.equal(owner.address);
    expect(await koda.balanceOf(at)).to.equal(0);
  });

  it("undoes everything when a recipient uses up all gas", async () => {
    const { owner, batch, koda } = await setup();
    const burner = await ethers.deployContract("MockGasBurner");
    await expect(batch.connect(owner).send(koda, await burner.getAddress(), [1, 2], { gasLimit: 500_000 })).to.be.reverted;
    for (const id of [1, 2]) expect(await koda.ownerOf(id)).to.equal(owner.address);
  });

  it("handles sending to yourself, token 0, the largest token id and the same id in two collections", async () => {
    const { owner, friend, batch, koda, deed } = await setup();
    await batch.connect(owner).send(koda, owner.address, [1, 1]);
    expect(await koda.ownerOf(1)).to.equal(owner.address);

    for (const id of [0n, ethers.MaxUint256]) await koda.mint(owner.address, id);
    await deed.mint(owner.address, 1);
    await batch.connect(owner).send(koda, friend.address, [0n, ethers.MaxUint256, 1]);
    expect(await deed.ownerOf(1)).to.equal(owner.address);
    await batch.connect(owner).send(deed, friend.address, [1]);
    expect(await koda.balanceOf(friend.address)).to.equal(3);
    expect(await deed.ownerOf(1)).to.equal(friend.address);
  });

  it("refuses a token that does not exist, a collection without safeTransferFrom and its own address as collection", async () => {
    const { owner, friend, batch, koda, at, more: [old] } = await setup(["MockOldCollection"]);
    await expect(batch.connect(owner).send(koda, friend.address, [1, 999])).to.be.reverted;
    for (const bad of [await old.getAddress(), at, ethers.ZeroAddress]) await expect(batch.connect(owner).send(bad, friend.address, [1])).to.be.reverted;
    expect(await koda.ownerOf(1)).to.equal(owner.address);
  });

  it("refuses cut off and malformed call data", async () => {
    const { owner, friend, batch, koda, at } = await setup();
    const data = batch.interface.encodeFunctionData("send", [await koda.getAddress(), friend.address, [1, 2]]);
    const word = (n: number) => 2 + 8 + n * 64;
    const bad = [
      data.slice(0, 10),
      data.slice(0, -64),
      data.slice(0, word(1)) + "f".repeat(64) + data.slice(word(2)),
      data.slice(0, word(2)) + "f".repeat(64) + data.slice(word(3)),
      data.slice(0, word(0)) + "f".repeat(64) + data.slice(word(1)),
      data.slice(0, word(3)) + "f".repeat(64) + data.slice(word(4)),
    ];
    for (const input of bad) await expect(owner.sendTransaction({ to: at, data: input })).to.be.reverted;
    for (const id of [1, 2]) expect(await koda.ownerOf(id)).to.equal(owner.address);
  });

  it("is not disturbed by ETH forced onto it", async () => {
    const { owner, friend, batch, koda, at } = await setup();
    await ethers.deployContract("MockForcedEth", [at], { value: 5n });
    expect(await ethers.provider.getBalance(at)).to.equal(5n);
    await batch.connect(owner).send(koda, friend.address, [1]);
    expect(await koda.ownerOf(1)).to.equal(friend.address);
  });

  it("is stopped by nobody else, and gives the admin no way to a token of a user", async () => {
    const { owner, stranger, admin, batch, koda, at } = await setup();
    for (const caller of [owner, stranger]) await expect(batch.connect(caller).stop()).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    expect(await batch.stopped()).to.equal(false);
    expect(await batch.owner()).to.equal(admin.address);

    await expect(batch.connect(admin).send(koda, admin.address, [1])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    await expect(koda.connect(admin).transferFrom(owner.address, admin.address, 1)).to.be.revertedWithCustomError(koda, "ERC721InsufficientApproval");
    expect(await koda.isApprovedForAll(owner.address, at)).to.equal(true);
  });

  it("belongs to the owner named at deployment, not to the deployer, and changes hands only when the new admin accepts", async () => {
    const { owner, stranger, admin, batch, koda } = await setup();
    const deployed = await ethers.deployContract("OwnerBatchTransfer", [admin.address, METAMASK], stranger);
    expect(await deployed.owner()).to.equal(admin.address);
    await expect(deployed.connect(stranger).stop()).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    await expect(ethers.deployContract("OwnerBatchTransfer", [ethers.ZeroAddress, METAMASK])).to.be.revertedWithCustomError(batch, "OwnableInvalidOwner");

    await expect(batch.connect(stranger).transferOwnership(stranger.address)).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    await batch.connect(admin).transferOwnership(stranger.address);
    await expect(batch.connect(stranger).stop()).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    await expect(batch.connect(owner).acceptOwnership()).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    expect(await batch.owner()).to.equal(admin.address);

    await batch.connect(stranger).acceptOwnership();
    await expect(batch.connect(admin).stop()).to.be.revertedWithCustomError(batch, "OwnableUnauthorizedAccount");
    await expect(batch.connect(stranger).send(koda, stranger.address, [1])).to.be.revertedWithCustomError(batch, "NotTokenOwner");
    await expect(batch.connect(stranger).rescue(koda, stranger.address, 1)).to.be.revertedWithCustomError(batch, "NotStranded");
    await batch.connect(stranger).stop();
    expect(await batch.stopped()).to.equal(true);
  });

  it("has no function but send, stop, rescue and the handover, and no way to run other code, create contracts or destroy itself", async () => {
    const { batch, at, owner } = await setup();
    expect(batch.interface.fragments.filter((f) => f.type === "function").map((f) => f.format()).sort()).to.deep.equal([
      "acceptOwnership()", "owner()", "pendingOwner()", "renounceOwnership()", "rescue(address,address,uint256)",
      "rescueERC20(address,address)", "rescueETH(address)", "send(address,address,uint256[])",
      "stop()", "stopped()", "transferOwnership(address)", "walletDelegate()",
    ]);

    const code = ethers.getBytes(await ethers.provider.getCode(at));
    const end = code.length - 2 - ((code[code.length - 2] << 8) | code[code.length - 1]);
    const used = new Set<number>();
    for (let i = 0; i < end; i++) {
      used.add(code[i]);
      if (code[i] >= 0x60 && code[i] <= 0x7f) i += code[i] - 0x5f;
    }
    const forbidden = { TLOAD: 0x5c, TSTORE: 0x5d, CREATE: 0xf0, CALLCODE: 0xf2, DELEGATECALL: 0xf4, CREATE2: 0xf5, SELFDESTRUCT: 0xff };
    expect(Object.entries(forbidden).filter(([, op]) => used.has(op)).map(([name]) => name)).to.deep.equal([]);
    expect(used.has(0xf1)).to.equal(true);
    for (const data of ["0x", "0x12345678", "0x23b872dd" + "00".repeat(96)]) await expect(owner.sendTransaction({ to: at, data })).to.be.reverted;
  });

  it("only ever moves the caller's own tokens, over 1,500 random calls", async () => {
    const users = (await ethers.getSigners()).slice(0, 5);
    const nfts = [await ethers.deployContract("MockNFT"), await ethers.deployContract("MockNFT"), await ethers.deployContract("MockCarelessNFT")];
    const batch = await deploy(users[0]);
    const at = await batch.getAddress();
    let seed = 20261218;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * n);
    };
    const owner = nfts.map(() => [] as number[]);
    const approved = nfts.map(() => users.map(() => true));
    for (let n = 0; n < nfts.length; n++) {
      for (let id = 0; id < 10; id++) {
        owner[n][id] = random(users.length);
        await nfts[n].mint(users[owner[n][id]].address, id);
      }
      for (const user of users) await nfts[n].connect(user).setApprovalForAll(at, true);
    }

    let sent = 0;
    let refused = 0;
    for (let round = 0; round < 1500; round++) {
      const caller = random(users.length);
      const to = random(users.length);
      if (random(10) === 0) {
        const c = random(nfts.length);
        approved[c][caller] = random(4) !== 0;
        await nfts[c].connect(users[caller]).setApprovalForAll(at, approved[c][caller]);
      }
      const n = random(nfts.length);
      const wishes = Array.from({ length: 1 + random(3) }, () => random(10));
      const picks = random(3) === 0 ? wishes : wishes.map((id) => {
        const own = owner[n].flatMap((user, token) => (user === caller ? [token] : []));
        return own.length > 0 ? own[random(own.length)] : id;
      });
      const after = owner.map((row) => [...row]);
      const allowed = picks.every((id) => {
        const fine = after[n][id] === caller && approved[n][caller];
        if (fine) after[n][id] = to;
        return fine;
      });
      const call = batch.connect(users[caller]).send(nfts[n], users[to].address, picks, { gasLimit: 1_000_000 });
      const went = await call.then(async (tx) => (await tx.wait())!.status === 1).catch(() => false);
      expect(went, `round ${round}`).to.equal(allowed);
      if (allowed) after.forEach((row, c) => (owner[c] = row));
      if (allowed) sent++;
      else refused++;
      if (round % 50 === 49) {
        for (let n = 0; n < nfts.length; n++) for (let id = 0; id < 10; id++) expect(await nfts[n].ownerOf(id)).to.equal(users[owner[n][id]].address);
      }
    }
    expect(sent).to.be.greaterThan(200);
    expect(refused).to.be.greaterThan(200);
  }).timeout(300_000);

  it("takes no ETH", async () => {
    const { owner, at } = await setup();
    await expect(owner.sendTransaction({ to: at, value: 1n })).to.be.reverted;
  });
});
