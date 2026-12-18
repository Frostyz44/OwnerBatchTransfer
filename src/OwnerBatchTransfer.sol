// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import "@openzeppelin/contracts/token/ERC721/IERC721.sol";

/// @notice Sends several ERC-721 tokens of the caller, all of one collection, to one address in one transaction.
contract OwnerBatchTransfer {
    address public immutable guardian;
    /// @notice The only EIP-7702 wallet code that may call send().
    address public immutable walletDelegate;
    bool public stopped;

    event Stopped();
    event Rescued(address indexed collection, uint256 indexed tokenId, address indexed to);

    error ZeroGuardian();
    error ZeroRecipient();
    error NotGuardian();
    error ContractStopped();
    error NotWallet();
    error NotStranded(uint256 tokenId);
    error NotOwner(uint256 tokenId);

    constructor(address guardian_, address walletDelegate_) {
        if (guardian_ == address(0)) revert ZeroGuardian();
        guardian = guardian_;
        walletDelegate = walletDelegate_;
    }

    /// @notice Stops send() permanently.
    function stop() external {
        if (msg.sender != guardian) revert NotGuardian();
        stopped = true;
        emit Stopped();
    }

    /// @notice Sends a token owned by this contract to an address.
    function rescue(IERC721 collection, address to, uint256 tokenId) external {
        if (msg.sender != guardian) revert NotGuardian();
        if (to == address(0)) revert ZeroRecipient();
        if (collection.ownerOf(tokenId) != address(this)) revert NotStranded(tokenId);
        emit Rescued(address(collection), tokenId, to);
        collection.transferFrom(address(this), to, tokenId);
    }

    /// @notice Sends the tokens to one address, all or none.
    /// @dev One collection per call: a second one could be a contract that takes a payment in the same transaction.
    function send(IERC721 collection, address to, uint256[] calldata tokenIds) external {
        if (stopped) revert ContractStopped();
        if (to == address(0)) revert ZeroRecipient();
        if (msg.sender != tx.origin || !_isWallet(msg.sender)) revert NotWallet();
        for (uint256 i = 0; i < tokenIds.length; ++i) {
            uint256 tokenId = tokenIds[i];
            if (collection.ownerOf(tokenId) != msg.sender) revert NotOwner(tokenId);
            collection.safeTransferFrom(msg.sender, to, tokenId);
        }
    }

    /// @dev No code, or an EIP-7702 delegation to walletDelegate.
    function _isWallet(address account) private view returns (bool) {
        return account.code.length == 0 || account.codehash == keccak256(abi.encodePacked(hex"ef0100", walletDelegate));
    }
}
