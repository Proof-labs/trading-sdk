"""Dictionary results returned by the bridge read methods."""

from __future__ import annotations

from typing import Generic, Literal, TypedDict, TypeVar

BridgeStatus = Literal["Active", "Paused", "WithdrawalBacklog"]
WithdrawalStatus = Literal["Pending", "Completed", "Failed", "Unknown"]
PayoutVerdict = Literal["Paid", "Dead", "Unknown"]
ParkCause = Literal["OverPerReceiptMax", "OverWindowCap", "BalanceOverflow", "Unknown"]


class BridgePayoutConfig(TypedDict):
    payout_multisig: bytes
    ops_wallet: bytes


class OperatorMember(TypedDict):
    key: bytes


class OperatorRegistry(TypedDict):
    deployment_id: bytes
    epoch: int
    threshold: int
    members: list[OperatorMember]


class BridgeWithdrawal(TypedDict):
    withdrawal_id: int
    owner: bytes
    amount: int
    solana_destination: bytes
    status: WithdrawalStatus
    request_height: int
    quarantined: bool


class ClearedPayout(TypedDict):
    vault: bytes
    squads_transaction_index: int


class WithdrawalPayoutReport(ClearedPayout):
    recorder: bytes
    registry_epoch: int
    recorded_at_ms: int


class WithdrawalPaidVote(ClearedPayout):
    voter: bytes
    registry_epoch: int
    verdict: PayoutVerdict
    signed_at_ms: int
    signature: bytes


class PendingWithdrawal(TypedDict):
    withdrawal: BridgeWithdrawal
    payout: WithdrawalPayoutReport | None
    votes: list[WithdrawalPaidVote]
    cleared_payouts: list[ClearedPayout]


class DepositLocator(TypedDict):
    top_index: int
    inner_index: int | None


DepositReadLocator = DepositLocator


class DepositVote(TypedDict):
    voter: bytes
    registry_epoch: int
    owner: bytes
    amount_micro_usdc: int
    signed_at_ms: int
    signature: bytes


class PendingDeposit(TypedDict):
    solana_tx_sig: bytes
    locator: DepositLocator | None
    votes: list[DepositVote]


class AgreedDeposit(TypedDict):
    owner: bytes
    amount_micro_usdc: int
    solana_tx_sig: bytes
    locator: DepositLocator | None
    registry_epoch: int
    agreed_height: int
    agreed_at_ms: int


class QueuedDeposit(TypedDict):
    sequence: int
    deposit: AgreedDeposit


class ParkedDeposit(TypedDict):
    deposit: AgreedDeposit
    cause: ParkCause
    parked_height: int


_Row = TypeVar("_Row")
_Cursor = TypeVar("_Cursor")


class BridgePage(TypedDict, Generic[_Row, _Cursor]):
    rows: list[_Row]
    next_cursor: _Cursor | None
