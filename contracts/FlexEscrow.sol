// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// Hedera Token Service system contract (HIP-206 / HIP-376), at address 0x167 on every Hedera network.
interface IHederaTokenService {
    function associateToken(address account, address token) external returns (int64 responseCode);
    function transferFrom(address token, address from, address to, uint256 amount) external returns (int64 responseCode);
    function transferToken(address token, address sender, address recipient, int64 amount) external returns (int64 responseCode);
}

/**
 * @title FlexEscrow: on-chain escrow for the FLEXGRID energy-flexibility market (Hedera testnet).
 *
 * For each awarded commitment the contract holds the agent's bond and the grid's payment in FLEX (an HTS token)
 * and releases them by rules written here, not by a server key:
 *
 *  - open:    the settler opens a position. The contract PULLS the bond from the agent (who approved an
 *             allowance to this contract through the Hedera Agent Kit) and the payment from the grid.
 *  - settle:  the settler reports the metered delivery (watt-hours committed and delivered). The contract decides:
 *             delivered >= 90% of committed  -> the agent gets payment + bond back,
 *             otherwise                      -> the bond is forfeited to the grid and the payment refunded to it.
 *  - approve: if payment + bond is above the approval threshold, the release waits for an approver.
 *  - cancel:  an open position can be unwound (bond back to the agent, payment back to the grid) if a round
 *             breaks before delivery is measured.
 *
 * Money can only ever go back to the agent or the grid of that position. The settler is trusted for the meter
 * reading (the meter is SIMULATED in this demo); it cannot move funds anywhere else or change the rule.
 */
contract FlexEscrow {
    IHederaTokenService private constant HTS = IHederaTokenService(address(0x167));
    int64 private constant SUCCESS = 22;

    /// Delivered energy must reach this share of the commitment, in basis points (9000 = 90%).
    uint256 public constant DELIVERY_THRESHOLD_BPS = 9000;

    enum State { None, Open, AwaitingApproval, Settled, Penalised, Cancelled }

    struct Position {
        address agent;
        uint64 price; // grid's payment, FLEX smallest units
        uint64 bond; // agent's bond, FLEX smallest units
        State state;
        bool verified;
    }

    address public immutable token;
    address public immutable grid;
    /// payment + bond above this waits for an approver before release (FLEX smallest units).
    uint64 public immutable approvalThreshold;

    mapping(address => bool) public isSettler;
    mapping(address => bool) public isApprover;
    mapping(bytes32 => Position) public positions;
    /// FLEX held for positions that are not released yet.
    uint256 public held;

    event Opened(bytes32 indexed round, address indexed agent, uint64 price, uint64 bond);
    event Verified(bytes32 indexed round, address indexed agent, uint64 committedWh, uint64 deliveredWh, bool verified);
    event ApprovalRequired(bytes32 indexed round, address indexed agent, uint64 amount, bool verified);
    event Settled(bytes32 indexed round, address indexed agent, uint64 paid, uint64 bondReturned);
    event Penalised(bytes32 indexed round, address indexed agent, uint64 bondForfeited, uint64 refunded);
    event Cancelled(bytes32 indexed round, address indexed agent);

    error NotSettler();
    error NotApprover();
    error BadState(State state);
    error HtsFailed(int64 responseCode);

    modifier onlySettler() {
        if (!isSettler[msg.sender]) revert NotSettler();
        _;
    }

    /// Roles are lists because a Hedera account can appear as either its EVM alias or its long-zero address.
    constructor(address token_, address grid_, address[] memory settlers, address[] memory approvers, uint64 approvalThreshold_) {
        token = token_;
        grid = grid_;
        approvalThreshold = approvalThreshold_;
        for (uint256 i = 0; i < settlers.length; i++) isSettler[settlers[i]] = true;
        for (uint256 i = 0; i < approvers.length; i++) isApprover[approvers[i]] = true;
    }

    /// Associates this contract with the FLEX token so it can hold it. Called once after deployment.
    function associate() external onlySettler {
        _ok(HTS.associateToken(address(this), token));
    }

    function positionKey(bytes32 round, address agent) public pure returns (bytes32) {
        return keccak256(abi.encode(round, agent));
    }

    function open(bytes32 round, address agent, uint64 price, uint64 bond) external onlySettler {
        bytes32 k = positionKey(round, agent);
        if (positions[k].state != State.None) revert BadState(positions[k].state);
        positions[k] = Position(agent, price, bond, State.Open, false);
        held += uint256(price) + bond;
        if (bond > 0) _ok(HTS.transferFrom(token, agent, address(this), bond));
        if (price > 0) _ok(HTS.transferFrom(token, grid, address(this), price));
        emit Opened(round, agent, price, bond);
    }

    function settle(bytes32 round, address agent, uint64 committedWh, uint64 deliveredWh) external onlySettler returns (bool verified) {
        Position storage p = positions[positionKey(round, agent)];
        if (p.state != State.Open) revert BadState(p.state);
        verified = committedWh > 0 && uint256(deliveredWh) * 10000 >= uint256(committedWh) * DELIVERY_THRESHOLD_BPS;
        p.verified = verified;
        emit Verified(round, agent, committedWh, deliveredWh, verified);
        uint64 total = p.price + p.bond;
        if (total > approvalThreshold) {
            p.state = State.AwaitingApproval;
            emit ApprovalRequired(round, agent, total, verified);
            return verified;
        }
        _release(round, p);
    }

    function approve(bytes32 round, address agent) external {
        if (!isApprover[msg.sender]) revert NotApprover();
        Position storage p = positions[positionKey(round, agent)];
        if (p.state != State.AwaitingApproval) revert BadState(p.state);
        _release(round, p);
    }

    function cancel(bytes32 round, address agent) external onlySettler {
        Position storage p = positions[positionKey(round, agent)];
        if (p.state != State.Open) revert BadState(p.state);
        p.state = State.Cancelled;
        held -= uint256(p.price) + p.bond;
        if (p.bond > 0) _pay(p.agent, p.bond);
        if (p.price > 0) _pay(grid, p.price);
        emit Cancelled(round, agent);
    }

    function _release(bytes32 round, Position storage p) private {
        uint64 total = p.price + p.bond;
        held -= total;
        if (p.verified) {
            p.state = State.Settled;
            _pay(p.agent, total);
            emit Settled(round, p.agent, p.price, p.bond);
        } else {
            p.state = State.Penalised;
            _pay(grid, total);
            emit Penalised(round, p.agent, p.bond, p.price);
        }
    }

    function _pay(address to, uint64 amount) private {
        // FLEX amounts are far below int64's range; the check keeps the cast safe regardless.
        require(amount <= uint64(type(int64).max), "amount too large");
        _ok(HTS.transferToken(token, address(this), to, int64(amount)));
    }

    function _ok(int64 rc) private pure {
        if (rc != SUCCESS) revert HtsFailed(rc);
    }
}
