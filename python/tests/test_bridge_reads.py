"""The `/v2/bridge/*` reads: routing, page decode, cursors, and the
exhausted page. Mirrors the TS `wire-reads.test.ts` bridge sections.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path

import httpx
import msgpack
import pytest

from proof_trading_sdk import BridgeDepositLocator, BridgePage, DepositVote, PendingDeposit
from proof_trading_sdk._native import deposit_cursor_bytes
from proof_trading_sdk.bridge_reads import DepositLocator, DepositReadLocator
from proof_trading_sdk.client import ExchangeClient
from proof_trading_sdk.errors import CodecError


# conformance/deposit-cursor.json, shared with the Rust and TypeScript tests.
_CURSOR_CASES = json.loads(
    (Path(__file__).parents[2] / "conformance/deposit-cursor.json").read_text()
)["cases"]
_NO_INNER_INDEX = next(case for case in _CURSOR_CASES if case["name"] == "no_inner_index")


@pytest.mark.parametrize("case", _CURSOR_CASES, ids=[case["name"] for case in _CURSOR_CASES])
def test_native_deposit_cursor_matches_shared_vector(case):
    assert deposit_cursor_bytes(
        bytes.fromhex(case["signature_hex"]), case["top_index"], case["inner_index"]
    ) == bytes.fromhex(case["cursor_hex"])


def test_deposit_read_locator_retains_its_original_import():
    assert DepositReadLocator is DepositLocator is BridgeDepositLocator


def _client(handler) -> ExchangeClient:
    c = ExchangeClient(gateway_url="http://test-gateway", chain_id=b"\x00" * 32)
    c._http = httpx.Client(
        base_url="http://test-gateway", transport=httpx.MockTransport(handler)
    )
    return c


def _view(payload) -> httpx.Response:
    return _packed_view(msgpack.packb(payload))


def _packed_view(payload: bytes) -> httpx.Response:
    data = base64.b64encode(payload).decode()
    return httpx.Response(200, json={"data": data})


VOTE_A = {"voter": b"\x11" * 32, "signature": b"\x77" * 64,
          "registry_epoch": 3, "verdict": "paid", "vault": b"\xa2" * 32,
          "squads_transaction_index": 7, "signed_at_ms": 1_700_000_000_123}
VOTE_B = {"voter": b"\x22" * 32, "signature": b"\x88" * 64,
          "registry_epoch": 3, "verdict": "dead", "vault": b"\xa2" * 32,
          "squads_transaction_index": 7, "signed_at_ms": 1_700_000_000_124}


class TestBridgeStatus:
    def test_decodes_the_bridge_status_enum(self):
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.path == "/v2/bridge/status"
            return _view("Paused")

        status = _client(handler).bridge_status()
        assert status == "Paused"

    def test_decodes_the_backlog_alert(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view("WithdrawalBacklog")

        assert _client(handler).bridge_status() == "WithdrawalBacklog"

    def test_rejects_unknown_status_variant(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view("UnknownStatus")

        with pytest.raises(CodecError, match="unknown variant"):
            _client(handler).bridge_status()

    @pytest.mark.parametrize("tag", [0, {"Paused": None}], ids=["index", "map"])
    def test_status_requires_a_string_tag(self, tag):
        with pytest.raises(CodecError, match="expected a MessagePack string"):
            _client(lambda _: _view(tag)).bridge_status()


class TestBridgePayoutConfig:
    def test_decodes_the_vault_and_rent_wallet(self):
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.path == "/v2/bridge/payout-config"
            return _view({"payout_multisig": b"\xb2" * 32, "ops_wallet": b"\xb3" * 32})

        assert _client(handler).bridge_payout_config() == {
            "payout_multisig": b"\xb2" * 32,
            "ops_wallet": b"\xb3" * 32,
        }

    def test_reads_none_while_unset(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view(None)

        assert _client(handler).bridge_payout_config() is None

    def test_missing_data_is_not_an_unset_config(self):
        with pytest.raises(CodecError, match="missing 'data'"):
            _client(lambda _: httpx.Response(200, json={})).bridge_payout_config()

    def test_invalid_base64_is_a_codec_error(self):
        with pytest.raises(CodecError, match="bridge decode: /v2/bridge/payout-config"):
            _client(lambda _: httpx.Response(200, json={"data": "!w=="})).bridge_payout_config()


class TestBridgeRegistry:
    def test_decodes_the_roster_of_operator_keys(self):
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.path == "/v2/bridge/registry"
            return _view(
                {
                    "deployment_id": b"\xa1" * 32,
                    "epoch": 3,
                    "threshold": 2,
                    "members": [{"key": b"\x11" * 32}, {"key": b"\x22" * 32}],
                }
            )

        registry = _client(handler).bridge_registry()
        assert registry == {
            "deployment_id": b"\xa1" * 32,
            "epoch": 3,
            "threshold": 2,
            "members": [{"key": b"\x11" * 32}, {"key": b"\x22" * 32}],
        }

    def test_an_explicit_epoch_rides_the_path(self):
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.path == "/v2/bridge/registry/7"
            return _view(
                {
                    "deployment_id": b"\xa1" * 32,
                    "epoch": 7,
                    "threshold": 1,
                    "members": [],
                }
            )

        assert _client(handler).bridge_registry(7)["epoch"] == 7

class TestPendingWithdrawals:
    def _page(self):
        return {
            "rows": [
                {
                    "withdrawal": {
                        "withdrawal_id": 103,
                        "owner": b"\xab" * 20,
                        "amount": 5_000_000,
                        "solana_destination": b"\xcd" * 32,
                        "status": "pending",
                        "request_height": 42,
                        "quarantined": False,
                    },
                    "payout": {
                        "recorder": b"\x11" * 32,
                        "vault": b"\xa2" * 32,
                        "squads_transaction_index": 7,
                        "registry_epoch": 3,
                        "recorded_at_ms": 1_700_000_000_000,
                    },
                    "votes": [VOTE_A, VOTE_B],
                    "cleared_payouts": [
                        {"vault": b"\xa2" * 32, "squads_transaction_index": 6}
                    ],
                }
            ],
            "next_cursor": 104,
        }

    def test_decodes_one_page_and_forwards_cursor_params(self):
        calls: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(f"{request.url.path}?{request.url.query.decode()}")
            return _view(self._page())

        page = _client(handler).pending_withdrawals(cursor=99, limit=50)
        assert calls == ["/v2/bridge/pending-withdrawals?cursor=99&limit=50"]
        row = page["rows"][0]
        assert row["withdrawal"] == {
            "withdrawal_id": 103,
            "owner": b"\xab" * 20,
            "amount": 5_000_000,
            "solana_destination": b"\xcd" * 32,
            "status": "Pending",
            "request_height": 42,
            "quarantined": False,
        }
        assert row["payout"]["recorder"] == b"\x11" * 32
        assert row["payout"]["recorded_at_ms"] == 1_700_000_000_000
        assert [v["verdict"] for v in row["votes"]] == ["Paid", "Dead"]
        assert row["votes"][1]["signature"] == b"\x88" * 64
        assert [v["signed_at_ms"] for v in row["votes"]] == [1_700_000_000_123, 1_700_000_000_124]
        assert row["cleared_payouts"] == [
            {"vault": b"\xa2" * 32, "squads_transaction_index": 6}
        ]
        assert page["next_cursor"] == 104

    @pytest.mark.parametrize("omit_field", [True, False], ids=["omitted", "null"])
    def test_cleared_payouts_read_as_empty_when_unset(self, omit_field):
        payload = self._page()
        row = payload["rows"][0]
        if omit_field:
            del row["cleared_payouts"]
        else:
            row["cleared_payouts"] = None

        page = _client(lambda _: _view(payload)).pending_withdrawals()
        assert page["rows"][0]["cleared_payouts"] == []

    def test_null_cleared_payouts_does_not_hide_a_duplicate(self):
        payload = self._page()
        row = payload["rows"][0]
        packer = msgpack.Packer()
        packed = (
            packer.pack_map_header(2)
            + packer.pack("rows")
            + packer.pack_array_header(1)
            + packer.pack_map_pairs([*row.items(), ("cleared_payouts", None)])
            + packer.pack("next_cursor")
            + packer.pack(payload["next_cursor"])
        )
        with pytest.raises(CodecError, match="duplicate msgpack map key"):
            _client(lambda _: _packed_view(packed)).pending_withdrawals()

    def test_decodes_the_exhausted_page(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view({"rows": [], "next_cursor": None})

        page = _client(handler).pending_withdrawals()
        assert page == {"rows": [], "next_cursor": None}

    def test_an_unknown_status_or_verdict_reads_as_unknown(self):
        payload = self._page()
        payload["rows"][0]["withdrawal"]["status"] = "expired"
        payload["rows"][0]["votes"][0] = VOTE_A | {"verdict": "expired"}

        def handler(request: httpx.Request) -> httpx.Response:
            return _view(payload)

        row = _client(handler).pending_withdrawals()["rows"][0]
        assert row["withdrawal"]["status"] == "Unknown"
        assert row["votes"][0]["verdict"] == "Unknown"

    def test_absent_quarantine_reads_false_and_a_non_bool_is_refused(self):
        payload = self._page()
        del payload["rows"][0]["withdrawal"]["quarantined"]

        def handler(request: httpx.Request) -> httpx.Response:
            return _view(payload)

        assert _client(handler).pending_withdrawals()["rows"][0]["withdrawal"]["quarantined"] is False
        payload["rows"][0]["withdrawal"]["quarantined"] = 1
        with pytest.raises(CodecError, match="quarantined"):
            _client(handler).pending_withdrawals()

    @pytest.mark.parametrize("field", ["withdrawal", "payout", "votes", "cleared_payouts"])
    def test_rejects_positional_nested_records(self, field):
        page = self._page()
        row = page["rows"][0]
        if field == "votes":
            vote = row["votes"][0]
            row[field] = [[vote[key] for key in (
                "voter", "registry_epoch", "verdict", "vault", "squads_transaction_index",
                "signed_at_ms", "signature",
            )]]
        elif field == "cleared_payouts":
            row[field] = [list(row[field][0].values())]
        else:
            row[field] = list(row[field].values())
        with pytest.raises(CodecError, match=rf"{field}: .*expected a MessagePack field map"):
            _client(lambda _: _view(page)).pending_withdrawals()


class TestPendingDeposits:
    def test_decodes_one_page_encodes_the_cursor_and_reads_the_second_page(self):
        signature = bytes.fromhex(_NO_INNER_INDEX["signature_hex"])
        top_index = _NO_INNER_INDEX["top_index"]

        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.path == "/v2/bridge/pending-deposits"
            if "cursor" in request.url.params:
                # The second request carries the first page's cursor unchanged.
                assert request.url.params["cursor"] == _NO_INNER_INDEX["cursor_hex"]
                return _view({"rows": []})
            return _view(
                {
                    "rows": [
                        {
                            "solana_tx_sig": signature,
                            "locator": {"top_index": 2, "inner_index": 5},
                            "votes": [{
                                "voter": b"\x11" * 32, "registry_epoch": 3,
                                "owner": b"\x66" * 20, "amount_micro_usdc": 1_000_000,
                                "signed_at_ms": 1_700_000_000_456,
                                "signature": b"\x77" * 64,
                                "deposit_token_account": b"\x11" * 32,
                            }],
                        }
                    ],
                    "next_cursor": {
                        "solana_tx_sig": signature,
                        "locator": {"top_index": top_index, "inner_index": None},
                    },
                }
            )

        client = _client(handler)
        page = client.pending_deposits()
        assert page.keys() == BridgePage.__required_keys__
        row = page["rows"][0]
        assert row.keys() == PendingDeposit.__required_keys__
        assert row["solana_tx_sig"] == signature
        assert row["locator"] == {"top_index": 2, "inner_index": 5}
        assert row["locator"].keys() == BridgeDepositLocator.__required_keys__
        assert row["votes"][0]["amount_micro_usdc"] == 1_000_000
        assert row["votes"][0]["signed_at_ms"] == 1_700_000_000_456
        assert "deposit_token_account" not in row["votes"][0]
        assert row["votes"][0].keys() == DepositVote.__required_keys__
        # The cursor is the route's form of the last scanned transfer.
        assert page["next_cursor"] == _NO_INNER_INDEX["cursor_hex"]
        assert client.pending_deposits(cursor=page["next_cursor"]) == {
            "rows": [],
            "next_cursor": None,
        }

    def test_decodes_the_exhausted_page(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view({"rows": [], "next_cursor": None})

        assert _client(handler).pending_deposits() == {
            "rows": [],
            "next_cursor": None,
        }

    def test_a_wrong_width_byte_field_is_refused(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view(
                {
                    "rows": [
                        {
                            "solana_tx_sig": b"\x99" * 63,
                            "locator": {"top_index": 0, "inner_index": None},
                            "votes": [],
                        }
                    ],
                    "next_cursor": None,
                }
            )

        try:
            _client(handler).pending_deposits()
        except CodecError as e:
            assert "solana_tx_sig" in str(e)
        else:
            raise AssertionError("expected a CodecError")


AGREED = {
    "owner": b"\x66" * 20, "amount_micro_usdc": 20_000_000_000, "solana_tx_sig": b"\x99" * 64,
    "locator": None, "registry_epoch": 3, "agreed_height": 50, "agreed_at_ms": 1_700_000_000_000,
}


class TestAgreedAndParkedDeposits:
    def test_decodes_the_credit_queue(self):
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.path == "/v2/bridge/agreed-deposits"
            return _view({"rows": [{"sequence": 7, "deposit": AGREED}], "next_cursor": 7})

        page = _client(handler).agreed_deposits()
        assert page == {"rows": [{"sequence": 7, "deposit": AGREED}], "next_cursor": 7}

    def test_keeps_exact_integers_and_the_existing_dict_keys(self):
        sequence = 2**64 - 1
        deposit = AGREED | {
            "deposit_token_account": [0x11] * 32,
            "future_field": "ignored",
        }
        page = _client(lambda _: _view({
            "rows": [{"sequence": sequence, "deposit": deposit}],
            "next_cursor": sequence,
        })).agreed_deposits()
        assert page == {
            "rows": [{"sequence": sequence, "deposit": AGREED}],
            "next_cursor": sequence,
        }

    @pytest.mark.parametrize("wire_cursor", [b"\xde\xad", [0xDE, 0xAD]])
    def test_decodes_a_parked_deposit_with_its_cause_and_a_hex_cursor(self, wire_cursor):
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.path == "/v2/bridge/parked-deposits"
            return _view({
                "rows": [{
                    "deposit": AGREED | {"deposit_token_account": b"\x11" * 32},
                    "cause": "over_window_cap",
                    "parked_height": 51,
                }],
                "next_cursor": wire_cursor,
            })

        page = _client(handler).parked_deposits()
        assert page["rows"][0]["cause"] == "OverWindowCap"
        assert page["rows"][0]["deposit"] == AGREED
        assert page["next_cursor"] == "dead"

    def test_decodes_a_deposit_parked_because_the_balance_cannot_hold_it(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view({
                "rows": [{"deposit": AGREED, "cause": "balance_overflow", "parked_height": 52}],
                "next_cursor": None,
            })

        page = _client(handler).parked_deposits()
        assert page["rows"][0]["cause"] == "BalanceOverflow"


class TestDepositCursorBounds:
    def test_an_index_outside_u16_is_a_codec_error(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return _view({
                "rows": [],
                "next_cursor": {"solana_tx_sig": b"\x99" * 64, "locator": {"top_index": 70000, "inner_index": None}},
            })

        with pytest.raises(CodecError, match="u16"):
            _client(handler).pending_deposits()


def test_rejects_trailing_messagepack():
    payload = msgpack.packb("Active") + b"\xc0"
    with pytest.raises(CodecError, match="malformed MessagePack"):
        _client(lambda _: _packed_view(payload)).bridge_status()


def test_rejects_duplicate_fields():
    payload = msgpack.Packer().pack_map_pairs([("rows", []), ("rows", [])])
    with pytest.raises(CodecError, match="duplicate"):
        _client(lambda _: _packed_view(payload)).pending_deposits()


@pytest.mark.parametrize("read", [
    ExchangeClient.pending_withdrawals,
    ExchangeClient.pending_deposits,
    ExchangeClient.agreed_deposits,
    ExchangeClient.parked_deposits,
])
def test_bridge_pages_reject_an_empty_positional_response(read):
    with pytest.raises(CodecError, match="expected a MessagePack field map"):
        read(_client(lambda _: _view([[], None])))


def test_bridge_registry_requires_named_members():
    registry = {
        "deployment_id": b"\xa1" * 32,
        "epoch": 3,
        "threshold": 1,
        "members": [[b"\x11" * 32]],
    }
    with pytest.raises(CodecError, match=r"members: \[0\]: expected a MessagePack field map"):
        _client(lambda _: _view(registry)).bridge_registry()


def test_bridge_payout_config_requires_names_when_present():
    with pytest.raises(CodecError, match="expected a MessagePack field map"):
        _client(lambda _: _view([b"\xb2" * 32, b"\xb3" * 32])).bridge_payout_config()


@pytest.mark.parametrize("cursor, location", [
    pytest.param(
        [b"\x99" * 64, {"top_index": 2, "inner_index": None}],
        "next_cursor",
        id="cursor",
    ),
    pytest.param(
        {"solana_tx_sig": b"\x99" * 64, "locator": [2, None]},
        "next_cursor: locator",
        id="locator",
    ),
])
def test_pending_deposits_require_named_cursor_records(cursor, location):
    page = {"rows": [], "next_cursor": cursor}
    with pytest.raises(CodecError, match=f"{location}: expected a MessagePack field map"):
        _client(lambda _: _view(page)).pending_deposits()


@pytest.mark.parametrize("row, location", [
    pytest.param([b"\x99" * 64, None, []], r"rows: \[0\]", id="row"),
    pytest.param(
        {"solana_tx_sig": b"\x99" * 64, "locator": [2, None], "votes": []},
        "locator",
        id="locator",
    ),
    pytest.param(
        {"solana_tx_sig": b"\x99" * 64, "locator": None, "votes": [
            [b"\x11" * 32, 3, b"\x66" * 20, 1_000_000, 1_700_000_000_456, b"\x77" * 64],
        ]},
        r"votes: \[0\]",
        id="vote",
    ),
])
def test_pending_deposits_require_named_rows_and_votes(row, location):
    page = {"rows": [row], "next_cursor": None}
    with pytest.raises(CodecError, match=f"{location}: expected a MessagePack field map"):
        _client(lambda _: _view(page)).pending_deposits()


@pytest.mark.parametrize("read, row", [
    pytest.param(ExchangeClient.agreed_deposits, {"sequence": 7}, id="agreed"),
    pytest.param(ExchangeClient.parked_deposits, {"cause": "over_window_cap", "parked_height": 51}, id="parked"),
])
def test_deposit_queues_require_named_agreed_deposit_records(read, row):
    page = {"rows": [row | {"deposit": list(AGREED.values())}], "next_cursor": None}
    with pytest.raises(CodecError, match="deposit: expected a MessagePack field map"):
        read(_client(lambda _: _view(page)))
