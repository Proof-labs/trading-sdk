"""Registered keys sign version 3 envelopes, starting with their own
RegisterKey."""

import pytest

import proof_trading_sdk as pts

UNBOUND = bytes(32)


@pytest.mark.parametrize(("scheme", "key_len", "sig_len"), [(1, 32, 64), (2, 1952, 3309)])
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


def test_unknown_scheme_is_refused():
    with pytest.raises(ValueError, match="unknown signature scheme"):
        pts.registered_public_key(3, bytes(32))


def test_register_key_is_refused_in_a_version_2_envelope():
    seed = bytes([6]) * 32
    action = pts.RegisterKey(scheme=1, key=pts.registered_public_key(1, seed))
    action_type, payload = pts.encode_action(action)
    with pytest.raises(ValueError, match="version 3"):
        pts.sign_and_encode(UNBOUND, action_type, payload, 1, seed)
