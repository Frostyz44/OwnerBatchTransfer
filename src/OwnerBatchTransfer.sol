// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";

/// @notice Sends several ERC-721 tokens of the caller, all of one collection, to one address in one transaction.
contract OwnerBatchTransfer is Ownable2Step {
    /// @notice The only EIP-7702 wallet code that may call send().
    address public immutable walletDelegate;
    bool public stopped;

    event Stopped();
    event Rescued(address indexed collection, uint256 indexed tokenId, address indexed to);
    event RescuedERC20(address indexed token, address indexed to, uint256 amount);
    event RescuedETH(address indexed to, uint256 amount);

    error ZeroRecipient();
    error ContractStopped();
    error NotWallet();
    error NotStranded(uint256 tokenId);
    error ETHNotSent();
    error NotTokenOwner(uint256 tokenId);

    constructor(address owner_, address walletDelegate_) Ownable(owner_) {
        walletDelegate = walletDelegate_;
    }

    /// @notice Stops send() permanently.
    function stop() external onlyOwner {
        stopped = true;
        emit Stopped();
    }

    /// @notice Sends a token owned by this contract to an address.
    function rescue(IERC721 collection, address to, uint256 tokenId) external onlyOwner {
        if (to == address(0)) revert ZeroRecipient();
        if (collection.ownerOf(tokenId) != address(this)) revert NotStranded(tokenId);
        emit Rescued(address(collection), tokenId, to);
        collection.transferFrom(address(this), to, tokenId);
    }

    /// @notice Sends all of an ERC-20 token this contract holds to an address.
    function rescueERC20(IERC20 token, address to) external onlyOwner {
        if (to == address(0)) revert ZeroRecipient();
        uint256 amount = token.balanceOf(address(this));
        emit RescuedERC20(address(token), to, amount);
        SafeERC20.safeTransfer(token, to, amount);
    }

    /// @notice Sends all ETH this contract holds to an address.
    function rescueETH(address to) external onlyOwner {
        if (to == address(0)) revert ZeroRecipient();
        uint256 amount = address(this).balance;
        emit RescuedETH(to, amount);
        (bool sent, ) = to.call{value: amount}("");
        if (!sent) revert ETHNotSent();
    }

    /// @notice Sends the tokens to one address, all or none.
    /// @dev One collection per call: a second one could be a contract that takes a payment in the same transaction.
    function send(IERC721 collection, address to, uint256[] calldata tokenIds) external {
        if (stopped) revert ContractStopped();
        if (to == address(0)) revert ZeroRecipient();
        if (msg.sender != tx.origin || !_isWallet(msg.sender)) revert NotWallet();
        for (uint256 i = 0; i < tokenIds.length; ++i) {
            uint256 tokenId = tokenIds[i];
            if (collection.ownerOf(tokenId) != msg.sender) revert NotTokenOwner(tokenId);
            collection.safeTransferFrom(msg.sender, to, tokenId);
        }
    }

    /// @dev No code, or an EIP-7702 delegation to walletDelegate.
    function _isWallet(address account) private view returns (bool) {
        return account.code.length == 0 || account.codehash == keccak256(abi.encodePacked(hex"ef0100", walletDelegate));
    }
}
