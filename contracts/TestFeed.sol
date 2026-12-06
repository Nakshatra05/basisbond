// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

/// @dev Local invariant/edge-case fixture. Deployment tooling uses the Chainlink proxy.
contract TestFeed {
    struct Observation { int256 price; uint256 at; }
    mapping(uint80 => Observation) private observations;
    uint80 public latest;

    function decimals() external pure returns (uint8) { return 8; }

    function put(uint80 round, int256 price, uint256 at) external {
        observations[round] = Observation(price, at);
        latest = round;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return getRoundData(latest);
    }

    function getRoundData(uint80 round) public view returns (uint80, int256, uint256, uint256, uint80) {
        Observation memory observation = observations[round];
        require(observation.at != 0, "No data");
        return (round, observation.price, observation.at, observation.at, round);
    }
}
