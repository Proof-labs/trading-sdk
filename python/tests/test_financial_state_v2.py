import base64
from pathlib import Path

import httpx
import msgpack
import pytest

from proof_trading_sdk import CodecError, ExchangeClient, SdkConfig

HOLDER = "ab" * 20
UNSET = "cd" * 20
FIXTURE = bytes.fromhex((Path(__file__).parents[2] / "conformance/financial-state-v2.hex").read_text().strip())


@pytest.fixture
def client():
    client = ExchangeClient(config=SdkConfig(gateway_url="https://gateway.example"))
    client._http.close()
    yield client
    client.close()


def mock(client, raw=FIXTURE, envelope=None):
    requests = []

    def respond(request):
        requests.append(request)
        return httpx.Response(200, json=envelope if envelope is not None else {"data": base64.b64encode(raw).decode()})

    client._http = httpx.Client(transport=httpx.MockTransport(respond))
    return requests


def read(client, markets=(1,), owners=(UNSET, "0x" + HOLDER.upper())):
    return client.financial_state_v2(list(markets), list(owners))


def test_fixture_and_gateway_route(client):
    requests = mock(client)
    state = read(client)
    assert len(requests) == 1
    assert requests[0].method == "GET"
    assert str(requests[0].url) == f"https://gateway.example/v2/financial/state?markets=1&owners={HOLDER},{UNSET}"
    assert state["format"] == 3
    assert state["finalized_height"] == 42
    holder, unset = state["accounts"]
    assert holder["owner"] == bytes.fromhex(HOLDER)
    assert holder["fee_override_seq"] == 1_765_000_000_001
    assert holder["fee_override"] == {"taker_fee_bps": 5, "maker_fee_bps": None}
    assert holder["positions"][0]["pending_funding"] == -12
    assert unset["fee_override_seq"] is None
    assert unset["balance"] is None
    assert state["markets"][0]["funding_rate"] == 12_345
    assert state["insurance_pools"] == [{"pool_id": 0, "balance": -2}]


def test_full_u64_seq_is_exact(client):
    raw = msgpack.unpackb(FIXTURE)
    raw["accounts"][0]["fee_override_seq"] = 2**64 - 1
    mock(client, msgpack.packb(raw))
    assert read(client)["accounts"][0]["fee_override_seq"] == 2**64 - 1


def test_older_node_leaves_the_key_out(client):
    raw = msgpack.unpackb(FIXTURE)
    for account in raw["accounts"]:
        del account["fee_override_seq"]
    mock(client, msgpack.packb(raw))
    state = read(client)
    assert all("fee_override_seq" not in account for account in state["accounts"])
    assert state["accounts"][0]["balance"] == 1_000_000


def test_seq_reported_for_only_some_accounts_is_refused(client):
    raw = msgpack.unpackb(FIXTURE)
    del raw["accounts"][1]["fee_override_seq"]
    mock(client, msgpack.packb(raw))
    with pytest.raises(CodecError):
        read(client)


@pytest.mark.parametrize("seq", [-1, "1", 1.0])
def test_malformed_seq_is_refused(client, seq):
    raw = msgpack.unpackb(FIXTURE)
    raw["accounts"][0]["fee_override_seq"] = seq
    mock(client, msgpack.packb(raw))
    with pytest.raises(CodecError):
        read(client)


def test_positional_v1_snapshot_is_refused(client):
    mock(client, msgpack.packb([3, 42, 1, [], [], None, []]))
    with pytest.raises(CodecError):
        read(client)


@pytest.mark.parametrize("markets,owners", [((1,), (HOLDER,)), ((2,), (HOLDER, UNSET))])
def test_response_for_another_selection_is_refused(client, markets, owners):
    mock(client)
    with pytest.raises(CodecError, match="coverage"):
        read(client, markets, owners)


@pytest.mark.parametrize(
    "markets,owners",
    [((), (HOLDER,)), ((1, 1), (HOLDER,)), ((0,), (HOLDER,)), ((True,), (HOLDER,)), ((1,), ()), ((1,), (HOLDER, HOLDER))],
)
def test_bad_selection_fails_before_any_request(client, markets, owners):
    requests = mock(client)
    with pytest.raises(ValueError):
        read(client, markets, owners)
    assert requests == []


@pytest.mark.parametrize("envelope", [{}, {"data": 123}, {"data": "invalid base64!"}])
def test_bad_envelope_fails(client, envelope):
    mock(client, envelope=envelope)
    with pytest.raises(CodecError):
        read(client)
