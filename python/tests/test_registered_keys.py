"""Registered keys sign version 3 envelopes, starting with their own
RegisterKey."""

import pytest

import proof_trading_sdk as pts

UNBOUND = bytes(32)


@pytest.mark.parametrize(("scheme", "key_len", "sig_len"), [(1, 32, 64), (2, 1952, 3309), (3, 897, 666)])
def test_register_key_signed_by_the_key(scheme, key_len, sig_len):
    seed = bytes([7]) * 32
    key = pts.registered_public_key(scheme, seed)
    assert len(key) == key_len
    action = pts.RegisterKey(scheme=scheme, key=key)
    action_type, payload = pts.encode_action(action)
    tx = pts.sign_and_encode_registered(UNBOUND, action_type, payload, 5, scheme, seed)
    decoded = pts.decode_tx(tx)
    assert decoded["version"] == 3
    assert decoded["address"] == pts.registered_address(scheme, key)
    assert len(decoded["signature"]) == sig_len
    assert decoded["payload"] == payload


def test_registered_address_refuses_a_key_of_the_wrong_length():
    with pytest.raises(ValueError):
        pts.registered_address(1, bytes(31))


def test_fn_dsa_derives_the_rust_cores_account():
    key = pts.registered_public_key(3, bytes([1]) * 32)
    assert pts.registered_address(3, key).hex() == "03a88413ed0f8d18af06456bae90dc507de8de79"


def test_unknown_scheme_is_refused():
    with pytest.raises(ValueError, match="unknown signature scheme"):
        pts.registered_public_key(4, bytes(32))


def test_register_key_is_refused_in_a_version_2_envelope():
    seed = bytes([6]) * 32
    action = pts.RegisterKey(scheme=1, key=pts.registered_public_key(1, seed))
    action_type, payload = pts.encode_action(action)
    with pytest.raises(ValueError, match="version 3"):
        pts.sign_and_encode(UNBOUND, action_type, payload, 1, seed)


@pytest.fixture
def registered_client():
    client = pts.ExchangeClient(
        gateway_url="http://g", secret_key=bytes([6]) * 32, chain_id=bytes([1]) * 32
    )
    client.set_registered_key(2, bytes([9]) * 32)
    return client


def test_client_signs_every_action_from_the_registered_address(registered_client):
    key = pts.registered_public_key(2, bytes([9]) * 32)
    address = pts.registered_address(2, key)
    for action in (
        pts.RegisterKey(scheme=2, key=key),
        pts.ApproveAgent(owner=address, agent_pubkey=bytes([2]) * 20),
    ):
        decoded = pts.decode_tx(registered_client.sign_action(action))
        assert decoded["version"] == 3
        assert decoded["address"] == address


def test_client_registers_its_key(registered_client, monkeypatch):
    sent = []
    monkeypatch.setattr(registered_client, "submit_action", lambda tx: sent.append(tx) or {})
    registered_client.register_key()
    assert pts.decode_tx(sent[0])["action_type"] == 0x39


def test_account_auth_names_the_registered_address(registered_client):
    auth = registered_client.account_auth()
    address = pts.registered_address(2, pts.registered_public_key(2, bytes([9]) * 32))
    assert auth["signer"] == address.hex()
    assert "public_key" not in auth
    assert len(bytes.fromhex(auth["signature"])) == 3309
