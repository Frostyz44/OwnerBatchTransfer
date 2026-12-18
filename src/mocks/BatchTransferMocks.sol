// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "../OwnerBatchTransfer.sol";

function _ids(uint256 tokenId) pure returns (uint256[] memory ids) {
    ids = new uint256[](1);
    ids[0] = tokenId;
}

contract MockNFT is ERC721("Mock", "MOCK") {
    function mint(address to, uint256 tokenId) external {
        _mint(to, tokenId);
    }
}

/// @dev Ignores `from`.
contract MockCarelessNFT {
    mapping(uint256 tokenId => address) public ownerOf;
    mapping(address owner => mapping(address operator => bool)) public isApprovedForAll;

    function mint(address to, uint256 tokenId) external {
        ownerOf[tokenId] = to;
    }

    function setApprovalForAll(address operator, bool approved) external {
        isApprovedForAll[msg.sender][operator] = approved;
    }

    function safeTransferFrom(address, address to, uint256 tokenId) external {
        require(isApprovedForAll[ownerOf[tokenId]][msg.sender], "not approved");
        ownerOf[tokenId] = to;
    }
}

/// @dev Calls send() again on receipt.
contract MockThievingReceiver is IERC721Receiver {
    uint256 public immutable target;
    bool public stole;

    constructor(uint256 target_) {
        target = target_;
    }

    function onERC721Received(address operator, address, uint256, bytes calldata) external returns (bytes4) {
        try OwnerBatchTransfer(operator).send(IERC721(msg.sender), address(this), _ids(target)) {
            stole = true;
        } catch {}
        return this.onERC721Received.selector;
    }
}

contract MockNoReceiver {}

/// @dev Sends every token straight back to its sender.
contract MockReturningReceiver is IERC721Receiver {
    function onERC721Received(address, address from, uint256 tokenId, bytes calldata) external returns (bytes4) {
        IERC721(msg.sender).transferFrom(address(this), from, tokenId);
        return this.onERC721Received.selector;
    }
}

/// @dev Owner contract like a multisig; can be told to stop the batch contract on receipt.
contract MockMultisig is IERC721Receiver {
    OwnerBatchTransfer public batch;
    bool public stopOnReceipt;

    function set(OwnerBatchTransfer batch_, bool stopOnReceipt_) external {
        batch = batch_;
        stopOnReceipt = stopOnReceipt_;
    }

    function accept() external {
        batch.acceptOwnership();
    }

    function stop() external {
        batch.stop();
    }

    function rescue(IERC721 nft, address to, uint256 tokenId) external {
        batch.rescue(nft, to, tokenId);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4) {
        if (stopOnReceipt) batch.stop();
        return this.onERC721Received.selector;
    }
}

/// @dev Uses up all gas on receipt.
contract MockGasBurner is IERC721Receiver {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        while (true) {}
        return bytes4(0);
    }
}

/// @dev Collection without safeTransferFrom, like CryptoKitties.
contract MockOldCollection {
    function ownerOf(uint256) external view returns (address) {
        return msg.sender == address(0) ? address(0) : tx.origin;
    }

    function transferFrom(address, address, uint256) external {}
}

contract MockForcedEth {
    constructor(address payable to) payable {
        selfdestruct(to);
    }
}

/// @dev Fake collection that goes after a real token.
contract MockEvilCollection {
    OwnerBatchTransfer private immutable _batch;
    IERC721 private immutable _real;
    address private immutable _victim;
    uint256 private immutable _tokenId;
    uint256 public attempts;
    uint256 public successes;

    constructor(OwnerBatchTransfer batch, IERC721 real, address victim, uint256 tokenId) {
        _batch = batch;
        _real = real;
        _victim = victim;
        _tokenId = tokenId;
    }

    function ownerOf(uint256) external view returns (address) {
        return tx.origin;
    }

    function safeTransferFrom(address, address to, uint256) external {
        attempts += 3;
        try _batch.send(_real, to, _ids(_tokenId)) {
            ++successes;
        } catch {}
        try _real.transferFrom(_victim, to, _tokenId) {
            ++successes;
        } catch {}
        try _real.safeTransferFrom(address(_batch), to, _tokenId) {
            ++successes;
        } catch {}
    }
}

/// @dev Tries to send the tokens of its caller.
contract MockPhishing {
    function claim(OwnerBatchTransfer batch, IERC721 nft, address to, uint256 tokenId) external {
        batch.send(nft, to, _ids(tokenId));
    }
}

interface INftTransfer {
    function transferFrom(address from, address to, uint256 tokenId) external;

    function setApprovalForAll(address operator, bool approved) external;
}

/// @dev Holds tokens and passes them on.
contract MockEscrow {
    function sendDirectly(INftTransfer nft, address to, uint256 tokenId) external {
        nft.transferFrom(address(this), to, tokenId);
    }

    function sendThrough(OwnerBatchTransfer batch, INftTransfer nft, address to, uint256 tokenId) external {
        nft.setApprovalForAll(address(batch), true);
        batch.send(IERC721(address(nft)), to, _ids(tokenId));
    }
}

/// @dev The same from its constructor.
contract MockEscrowAtBirth {
    constructor(OwnerBatchTransfer batch, INftTransfer nft, address to, uint256 tokenId) {
        nft.setApprovalForAll(address(batch), true);
        batch.send(IERC721(address(nft)), to, _ids(tokenId));
    }
}

contract MockCoin {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}
