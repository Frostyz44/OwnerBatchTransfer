// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";

/// @dev Sale without royalty as the recipient: pays the seller and passes the token on to the buyer.
contract MockSettlement {
    IERC20 private immutable _coin;
    address private immutable _buyer;
    uint256 private immutable _price;

    constructor(IERC20 coin, address buyer, uint256 price) {
        _coin = coin;
        _buyer = buyer;
        _price = price;
    }

    function onERC721Received(address, address from, uint256 tokenId, bytes calldata) external returns (bytes4) {
        require(_coin.transferFrom(_buyer, from, _price), "not paid");
        IERC721(msg.sender).transferFrom(address(this), _buyer, tokenId);
        return this.onERC721Received.selector;
    }
}

/// @dev Wallet code no transfer list knows.
contract MockDelegate {}
