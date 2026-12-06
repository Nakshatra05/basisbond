// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

interface IPriceFeed {
    function decimals() external view returns (uint8);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
    function getRoundData(uint80 round) external view returns (uint80, int256, uint256, uint256, uint80);
}

/// @notice Single-fill forecasts collateralized with native Sepolia ETH.
contract BasisBond {
    enum Status { Open, Filled, Hit, Miss, Voided, Cancelled }

    struct Listing {
        uint256 id;
        address maker;
        address taker;
        uint96 bond;
        uint96 premium;
        uint64 target;
        uint64 maturity;
        uint80 referenceRound;
        uint80 settlementRound;
        uint64 referencePrice;
        uint64 settlementPrice;
        bool above;
        Status status;
    }

    uint256 public constant MIN_LEAD = 15 minutes;
    uint256 public constant MAX_LEAD = 7 days;
    uint256 public constant BUY_CUTOFF = 5 minutes;
    uint256 public constant OBSERVATION_WINDOW = 24 hours;
    uint256 public constant PROOF_WINDOW = 24 hours;
    uint256 public constant MAX_QUOTE_AGE = 24 hours;
    uint256 public constant MIN_AMOUNT = 0.000001 ether;
    uint256 public constant MAX_AMOUNT = 10 ether;
    uint256 public constant MAX_TARGET = 1_000_000 * 1e8;

    IPriceFeed public immutable feed;
    uint256 public listingCount;
    mapping(uint256 => Listing) private listings;
    mapping(address => uint256[]) private activity;
    mapping(address => uint256) public claimable;

    error InvalidFeed();
    error InvalidTerms();
    error InvalidRound();
    error InvalidListing();
    error InvalidState();
    error TooEarly();
    error WindowClosed();
    error Unauthorized();
    error WrongValue();
    error EmptyClaim();
    error TransferFailed();

    event Listed(uint256 indexed id, address indexed maker, bool above, uint64 target, uint64 maturity, uint96 premium, uint96 bond);
    event Filled(uint256 indexed id, address indexed taker);
    event Resolved(uint256 indexed id, Status status, uint80 round, uint64 price);
    event Claimed(address indexed owner, address indexed recipient, uint256 amount);

    constructor(address oracle) {
        if (oracle.code.length == 0 || IPriceFeed(oracle).decimals() != 8) revert InvalidFeed();
        feed = IPriceFeed(oracle);
    }

    function list(bool above, uint64 target, uint64 maturity, uint96 premium) external payable returns (uint256 id) {
        if (
            target == 0 || target > MAX_TARGET ||
            maturity < block.timestamp + MIN_LEAD || maturity > block.timestamp + MAX_LEAD ||
            premium < MIN_AMOUNT || msg.value < premium || msg.value > MAX_AMOUNT
        ) revert InvalidTerms();

        (uint80 round, int256 price,, uint256 updated, uint80 answeredIn) = feed.latestRoundData();
        if (
            !_validObservation(round, price, updated, answeredIn) ||
            block.timestamp - updated > MAX_QUOTE_AGE
        ) revert InvalidRound();

        id = ++listingCount;
        Listing storage item = listings[id];
        item.id = id;
        item.maker = msg.sender;
        item.bond = uint96(msg.value);
        item.premium = premium;
        item.target = target;
        item.maturity = maturity;
        item.referenceRound = round;
        item.referencePrice = uint64(uint256(price));
        item.above = above;
        activity[msg.sender].push(id);
        emit Listed(id, msg.sender, above, target, maturity, premium, item.bond);
    }

    function buy(uint256 id) external payable {
        Listing storage item = _listing(id);
        if (item.status != Status.Open) revert InvalidState();
        if (item.maker == msg.sender) revert Unauthorized();
        if (block.timestamp + BUY_CUTOFF >= item.maturity) revert WindowClosed();
        if (msg.value != item.premium) revert WrongValue();
        item.taker = msg.sender;
        item.status = Status.Filled;
        activity[msg.sender].push(id);
        emit Filled(id, msg.sender);
    }

    function cancel(uint256 id) external {
        Listing storage item = _listing(id);
        if (item.status != Status.Open) revert InvalidState();
        // After the buy window closes, anyone may return an unfilled listing's bond.
        if (item.maker != msg.sender && block.timestamp + BUY_CUTOFF < item.maturity) revert Unauthorized();
        item.status = Status.Cancelled;
        claimable[item.maker] += item.bond;
        emit Resolved(id, item.status, 0, 0);
    }

    function settle(uint256 id, uint80 round) external {
        Listing storage item = _listing(id);
        if (item.status != Status.Filled) revert InvalidState();
        if (block.timestamp < item.maturity) revert TooEarly();
        if (block.timestamp >= uint256(item.maturity) + OBSERVATION_WINDOW + PROOF_WINDOW) revert WindowClosed();
        if (round <= item.referenceRound || uint64(round) <= 1 || round >> 64 != item.referenceRound >> 64) {
            revert InvalidRound();
        }

        (uint256 observedAt, uint64 price) = _readRound(round);
        (uint256 previousAt,) = _readRound(round - 1);
        if (previousAt >= item.maturity || observedAt < item.maturity || observedAt > uint256(item.maturity) + OBSERVATION_WINDOW) {
            revert InvalidRound();
        }

        bool hit = item.above ? price >= item.target : price <= item.target;
        item.settlementRound = round;
        item.settlementPrice = price;
        item.status = hit ? Status.Hit : Status.Miss;
        claimable[hit ? item.maker : item.taker] += uint256(item.bond) + item.premium;
        emit Resolved(id, item.status, round, price);
    }

    function voidStale(uint256 id) external {
        Listing storage item = _listing(id);
        if (item.status != Status.Filled) revert InvalidState();
        if (block.timestamp < uint256(item.maturity) + OBSERVATION_WINDOW + PROOF_WINDOW) revert TooEarly();
        item.status = Status.Voided;
        claimable[item.maker] += item.bond;
        claimable[item.taker] += item.premium;
        emit Resolved(id, item.status, 0, 0);
    }

    function claim(address payable recipient) external {
        if (recipient == address(0) || recipient == address(this)) revert Unauthorized();
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert EmptyClaim();
        claimable[msg.sender] = 0;
        (bool success,) = recipient.call{value: amount}("");
        if (!success) revert TransferFailed();
        emit Claimed(msg.sender, recipient, amount);
    }

    function getListing(uint256 id) external view returns (Listing memory) {
        return _listing(id);
    }

    function getListings(uint256 newestId, uint256 limit) external view returns (Listing[] memory page) {
        uint256 cursor = newestId == 0 ? listingCount : newestId;
        if (cursor > listingCount || limit == 0 || limit > 24) revert InvalidTerms();
        uint256 length = cursor < limit ? cursor : limit;
        page = new Listing[](length);
        for (uint256 i; i < length; ++i) page[i] = listings[cursor - i];
    }

    function getActivity(address participant, uint256 offset, uint256 limit)
        external view returns (Listing[] memory page, uint256 total)
    {
        uint256[] storage ids = activity[participant];
        total = ids.length;
        if (offset > total || limit == 0 || limit > 24) revert InvalidTerms();
        uint256 remaining = total - offset;
        uint256 length = remaining < limit ? remaining : limit;
        page = new Listing[](length);
        for (uint256 i; i < length; ++i) page[i] = listings[ids[remaining - i - 1]];
    }

    function _listing(uint256 id) private view returns (Listing storage item) {
        if (id == 0 || id > listingCount) revert InvalidListing();
        return listings[id];
    }

    function _readRound(uint80 round) private view returns (uint256 updated, uint64 price) {
        (uint80 returned, int256 value,, uint256 at, uint80 answeredIn) = feed.getRoundData(round);
        if (returned != round || !_validObservation(returned, value, at, answeredIn)) revert InvalidRound();
        return (at, uint64(uint256(value)));
    }

    function _validObservation(uint80 round, int256 price, uint256 updated, uint80 answeredIn) private view returns (bool) {
        return round != 0 && answeredIn >= round && price > 0 && uint256(price) <= type(uint64).max && updated != 0 && updated <= block.timestamp;
    }
}
