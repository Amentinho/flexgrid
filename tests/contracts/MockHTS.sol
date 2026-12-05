// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// Test double for the Hedera Token Service system contract at 0x167: balances, allowances and response codes.
contract MockHTS {
    int64 constant SUCCESS = 22;
    int64 constant INSUFFICIENT_TOKEN_BALANCE = 178;
    int64 constant SPENDER_DOES_NOT_HAVE_ALLOWANCE = 292;
    int64 constant INVALID_SIGNATURE = 7;
    int64 constant TOKEN_NOT_ASSOCIATED_TO_ACCOUNT = 184;

    mapping(address => mapping(address => uint256)) public balance; // token => account => amount
    mapping(address => mapping(address => mapping(address => uint256))) public allowance; // token => owner => spender
    mapping(address => mapping(address => bool)) public associated; // token => account

    function mint(address token, address to, uint256 amount) external { balance[token][to] += amount; associated[token][to] = true; }
    function approve(address token, address owner, address spender, uint256 amount) external { allowance[token][owner][spender] = amount; }

    function associateToken(address account, address token) external returns (int64) {
        if (msg.sender != account) return INVALID_SIGNATURE;
        associated[token][account] = true;
        return SUCCESS;
    }

    function transferFrom(address token, address from, address to, uint256 amount) external returns (int64) {
        if (allowance[token][from][msg.sender] < amount) return SPENDER_DOES_NOT_HAVE_ALLOWANCE;
        allowance[token][from][msg.sender] -= amount;
        return _move(token, from, to, amount);
    }

    function transferToken(address token, address sender, address recipient, int64 amount) external returns (int64) {
        if (msg.sender != sender) return INVALID_SIGNATURE;
        return _move(token, sender, recipient, uint256(uint64(amount)));
    }

    function _move(address token, address from, address to, uint256 amount) private returns (int64) {
        if (!associated[token][to]) return TOKEN_NOT_ASSOCIATED_TO_ACCOUNT;
        if (balance[token][from] < amount) return INSUFFICIENT_TOKEN_BALANCE;
        balance[token][from] -= amount;
        balance[token][to] += amount;
        return SUCCESS;
    }
}
