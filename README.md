# OwnerBatchTransfer

Sends several ERC-721 tokens of the caller, all of one collection, to one address in one transaction. Not deployed yet.

- `send(collection, to, tokenIds)`: all or none. Tokens move from `msg.sender`, who must own them, straight to the recipient.
- Callers: wallets only (`msg.sender == tx.origin`), without code or with one EIP-7702 delegate fixed at deployment. No contracts.
- One collection per call: with several, a contract posing as a collection could take a payment in the same transaction.
- The owner is named at deployment and can do two things: `stop()` ends `send()` for good; `rescue`, `rescueERC20` and `rescueETH` return what got stuck in this contract by mistake, also after a stop.
- The owner never reaches a token of a user. Handing over the ownership takes two steps (OpenZeppelin `Ownable2Step`).
- No orders, no payments, no upgrade. A plain ETH transfer to it is refused.

Planned delegate: MetaMask's `0x63c0c19a282a1b52b07dd5a65b58948a07dae32b`, because ERC721-C List 13 accepts it. If the list ever drops that delegate, this contract has to come off the list too: the validator sees this contract as the caller, not the wallet's delegate.

## Deployment

Through the deterministic factory `0x4e59b44847b379578588920cA78FbF26c0B4956C`. The address depends only on the code, the owner and the delegate, so it is the same on every chain, and anyone can deploy it for the owner.

```
OWNER=<address> RPC_URL=<url> npm run deploy
OWNER=<address> RPC_URL=<url> PRIVATE_KEY=<key> CONFIRM=yes npm run deploy
```

The first line only prints the address. The code must not change between two chains, comments included.

## Tests

```
npm install
npm test
ETH_MAINNET_RPC=<url> npm run test:fork
```

The fork tests use the real Koda, Otherdeed Expanded and Otherdeed contracts with the real transfer validator.
