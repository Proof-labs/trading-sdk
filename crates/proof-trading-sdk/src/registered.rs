//! Keys registered on chain, and the version 3 envelopes they sign.
//!
//! A registered key signs `[3, action_type, seq, address, payload, signature]`
//! instead of carrying its public key in every transaction. The address is
//! `scheme byte || keccak256(scheme byte || key)[..19]`, and the key signs
//! [`crate::crypto::registered_signing_message`]. A key registers itself with
//! [`crate::types::RegisterKey`], sent in a version 3 envelope it signs, and
//! signs other actions from the next block.
//!
//! Every scheme derives from a 32-byte seed: the Ed25519 secret key, the
//! ML-DSA-65 `xi` of FIPS 204 `KeyGen_internal`, or the seed of `fn-dsa`'s
//! FN-DSA-512 key generation. ML-DSA-65 signs with the deterministic variant
//! and an empty context, which the engine's pure ML-DSA-65 verifier accepts.
//! FN-DSA-512 signs with fresh randomness, so no two signatures are alike:
//! two different ones over the same salted hash would leak the key.

use ed25519_dalek::Signer as _;
use fn_dsa_kgen::{KeyPairGenerator as _, KeyPairGenerator512, FN_DSA_LOGN_512};
use fn_dsa_sign::{SigningKey as _, SigningKey512, DOMAIN_NONE, HASH_ID_RAW};
use ml_dsa::signature::Keypair as _;
use ml_dsa::MlDsa65;
use rand_core::{CryptoRng, OsRng, RngCore};
use zeroize::Zeroizing;

use crate::codec;
use crate::crypto;
use crate::keys::{KeyError, KeySignature, PublicKey, Scheme};
use crate::types::{Action, ExecError, OwnerAddress};

/// A registered key's private half, derived from a 32-byte seed. The key
/// material is zeroized on drop.
pub enum RegisteredKey {
    Ed25519(Box<ed25519_dalek::SigningKey>),
    MlDsa65(Box<ml_dsa::SigningKey<MlDsa65>>),
    FnDsa512(Box<FnDsa512Key>),
}

/// An encoded FN-DSA-512 key pair.
pub struct FnDsa512Key {
    secret: Zeroizing<Vec<u8>>,
    public: Vec<u8>,
}

impl FnDsa512Key {
    fn from_seed(seed: &[u8; 32]) -> Self {
        let mut secret = Zeroizing::new(vec![0; fn_dsa_kgen::sign_key_size(FN_DSA_LOGN_512)]);
        let mut public = vec![0; fn_dsa_kgen::vrfy_key_size(FN_DSA_LOGN_512)];
        KeyPairGenerator512::default().keygen(
            FN_DSA_LOGN_512,
            &mut SeedRng(seed),
            &mut secret,
            &mut public,
        );
        Self { secret, public }
    }

    fn sign(&self, msg: &[u8]) -> Result<Vec<u8>, RegisteredSignError> {
        // `sign` cannot report a failing RNG, so draw its seed first.
        let mut seed = Zeroizing::new([0u8; 40]);
        OsRng
            .try_fill_bytes(seed.as_mut())
            .map_err(|_| RegisteredSignError::Randomness)?;
        let mut signature = vec![0; Scheme::FnDsa512.signature_len()];
        SigningKey512::decode(&self.secret)
            .and_then(|mut key| {
                key.sign(
                    &mut SeedRng(seed.as_ref()),
                    &DOMAIN_NONE,
                    &HASH_ID_RAW,
                    msg,
                    &mut signature,
                )
            })
            .ok_or(RegisteredSignError::FnDsa)?;
        Ok(signature)
    }
}

/// Hands `fn-dsa` the one seed it asks for: 32 bytes to generate a key, 40 to
/// sign. Its version is pinned, so a changed length fails the tests.
struct SeedRng<'a>(&'a [u8]);

impl RngCore for SeedRng<'_> {
    fn next_u32(&mut self) -> u32 {
        rand_core::impls::next_u32_via_fill(self)
    }
    fn next_u64(&mut self) -> u64 {
        rand_core::impls::next_u64_via_fill(self)
    }
    fn fill_bytes(&mut self, dest: &mut [u8]) {
        dest.copy_from_slice(self.0);
    }
    fn try_fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), rand_core::Error> {
        self.fill_bytes(dest);
        Ok(())
    }
}

impl CryptoRng for SeedRng<'_> {}

impl RegisteredKey {
    /// Derive the key for `scheme` from `seed`.
    pub fn from_seed(scheme: Scheme, seed: &[u8; 32]) -> Self {
        match scheme {
            Scheme::Ed25519 => Self::Ed25519(Box::new(ed25519_dalek::SigningKey::from_bytes(seed))),
            Scheme::MlDsa65 => {
                Self::MlDsa65(Box::new(ml_dsa::SigningKey::from_seed(&(*seed).into())))
            }
            Scheme::FnDsa512 => Self::FnDsa512(Box::new(FnDsa512Key::from_seed(seed))),
        }
    }

    pub const fn scheme(&self) -> Scheme {
        match self {
            Self::Ed25519(_) => Scheme::Ed25519,
            Self::MlDsa65(_) => Scheme::MlDsa65,
            Self::FnDsa512(_) => Scheme::FnDsa512,
        }
    }

    pub fn public_key(&self) -> PublicKey {
        let bytes = match self {
            Self::Ed25519(key) => key.verifying_key().to_bytes().to_vec(),
            Self::MlDsa65(key) => key.verifying_key().encode().to_vec(),
            Self::FnDsa512(key) => key.public.clone(),
        };
        PublicKey::new(self.scheme(), bytes)
            .unwrap_or_else(|_| unreachable!("a derived key has its scheme's length"))
    }

    /// The account this key signs for.
    pub fn address(&self) -> OwnerAddress {
        self.public_key().address()
    }

    /// Sign `msg` under the key's scheme.
    pub fn sign(&self, msg: &[u8]) -> Result<KeySignature, RegisteredSignError> {
        let bytes = match self {
            Self::Ed25519(key) => key.sign(msg).to_bytes().to_vec(),
            Self::MlDsa65(key) => key
                .expanded_key()
                .sign_deterministic(msg, &[])
                .map_err(|_| RegisteredSignError::MlDsa)?
                .encode()
                .to_vec(),
            Self::FnDsa512(key) => key.sign(msg)?,
        };
        KeySignature::new(self.scheme(), bytes).map_err(RegisteredSignError::Key)
    }
}

/// Why a registered key could not sign or encode a transaction.
#[derive(Debug, derive_more::Display)]
pub enum RegisteredSignError {
    #[display("encode: {_0}")]
    Encode(ExecError),
    #[display("{_0}")]
    Key(KeyError),
    /// ML-DSA rejection sampling found no signature. FIPS 204 makes this
    /// negligibly rare.
    #[display("ML-DSA-65 signing failed")]
    MlDsa,
    #[display("FN-DSA-512 signing failed")]
    FnDsa,
    /// The host has no secure randomness, which FN-DSA-512 signing needs.
    #[display("no secure randomness to sign with")]
    Randomness,
}

impl std::error::Error for RegisteredSignError {}

/// The engine refuses `RegisterKey` in a version 2 envelope: the key it
/// registers must sign it, through [`sign_and_encode`].
#[derive(Debug, derive_more::Display)]
#[display("RegisterKey must be signed by the key it registers, in a version 3 envelope (sign_and_encode_registered)")]
pub struct RegisterKeyNeedsRegisteredSigner;

impl std::error::Error for RegisterKeyNeedsRegisteredSigner {}

/// Refuse to sign `action_type` into a version 2 envelope when the engine
/// would refuse it there.
pub fn check_inline_signable(action_type: u8) -> Result<(), RegisterKeyNeedsRegisteredSigner> {
    if action_type == crate::codec::ActionType::RegisterKey as u8 {
        return Err(RegisterKeyNeedsRegisteredSigner);
    }
    Ok(())
}

/// Sign an already-encoded payload with `key` and encode the version 3
/// envelope.
pub fn sign_and_encode_payload(
    chain_id: &[u8; 32],
    action_type: u8,
    payload: &[u8],
    seq: u64,
    key: &RegisteredKey,
) -> Result<Vec<u8>, RegisteredSignError> {
    let address = key.address();
    let msg = crypto::registered_signing_message(chain_id, action_type, seq, &address, payload);
    let signed = codec::RegisteredSignature::new(address, key.sign(&msg)?)
        .map_err(RegisteredSignError::Key)?;
    codec::encode_registered_tx_raw(action_type, payload, seq, &signed)
        .map_err(RegisteredSignError::Encode)
}

/// Sign `action` with `key` and encode the version 3 envelope.
pub fn sign_and_encode(
    chain_id: &[u8; 32],
    action: &Action,
    seq: u64,
    key: &RegisteredKey,
) -> Result<Vec<u8>, RegisteredSignError> {
    // The typed codec only encodes whole envelopes, so take the canonical
    // (action_type, payload) from an unsigned one, as `sign_action` does.
    let unsigned = codec::encode_signed_tx(action, seq, &[0; 32], &[0; 64])
        .map_err(RegisteredSignError::Encode)?;
    let raw = codec::decode_tx_raw(&unsigned).map_err(RegisteredSignError::Encode)?;
    sign_and_encode_payload(chain_id, raw.action_type, &raw.payload, seq, key)
}

/// The `RegisterKey` action for `key`: sign it with [`sign_and_encode`] using
/// the same key.
pub fn register_key_action(key: &RegisteredKey) -> Action {
    Action::RegisterKey(crate::types::RegisterKey {
        key: key.public_key(),
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::codec::{decode_tx, TxSigner};
    use ml_dsa::signature::Verifier as _;

    const CHAIN: [u8; 32] = crypto::UNBOUND_CHAIN_ID;

    #[test]
    fn address_leads_with_the_scheme_byte() {
        for scheme in Scheme::ALL {
            let key = RegisteredKey::from_seed(scheme, &[7; 32]);
            let address = key.address();
            assert_eq!(address.as_bytes()[0], scheme.byte());
            assert_eq!(address.scheme(), Ok(scheme));
            assert_eq!(key.public_key().as_bytes().len(), scheme.public_key_len());
        }
    }

    #[test]
    fn register_key_round_trips_for_every_scheme() {
        for scheme in Scheme::ALL {
            let key = RegisteredKey::from_seed(scheme, &[9; 32]);
            let action = register_key_action(&key);
            let tx = sign_and_encode(&CHAIN, &action, 42, &key).unwrap();
            let decoded = decode_tx(&tx).unwrap();
            assert_eq!(decoded.seq, 42);
            let TxSigner::Registered(signed) = &decoded.auth.signer else {
                panic!("version 3 envelope");
            };
            assert_eq!(signed.address(), &key.address());
            assert_eq!(signed.signature().as_bytes().len(), scheme.signature_len());
            let crate::types::Action::RegisterKey(register) = decoded.action else {
                panic!("RegisterKey");
            };
            assert_eq!(register.key, key.public_key());
        }
    }

    #[test]
    fn ml_dsa_signature_verifies_over_the_v3_message() {
        let key = RegisteredKey::from_seed(Scheme::MlDsa65, &[3; 32]);
        let action = register_key_action(&key);
        let tx = sign_and_encode(&CHAIN, &action, 5, &key).unwrap();
        let decoded = decode_tx(&tx).unwrap();
        let TxSigner::Registered(signed) = &decoded.auth.signer else {
            panic!("version 3 envelope");
        };
        let msg = crypto::registered_signing_message(
            &CHAIN,
            decoded.auth.action_type,
            5,
            signed.address(),
            &decoded.auth.payload,
        );
        let RegisteredKey::MlDsa65(inner) = &key else {
            panic!("ML-DSA-65 key");
        };
        let signature =
            ml_dsa::Signature::<MlDsa65>::try_from(signed.signature().as_bytes()).unwrap();
        inner.verifying_key().verify(&msg, &signature).unwrap();
    }

    /// exchange-wire `register_key_frozen_vector`: the Ed25519 key of seed
    /// `0x42` × 32 registers itself on the unbound chain at seq
    /// 1,780,000,000,000.
    #[test]
    fn register_key_matches_the_engine_frozen_vector() {
        const FROZEN: &str = include_str!("../../spec/golden-vectors/register_key_ed25519.hex");
        let key = RegisteredKey::from_seed(Scheme::Ed25519, &[0x42; 32]);
        let tx =
            sign_and_encode(&CHAIN, &register_key_action(&key), 1_780_000_000_000, &key).unwrap();
        let hex: String = tx.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, FROZEN.trim());
    }

    /// The engine's verifier (`verify_registered`, aws-lc-rs for ML-DSA-65)
    /// accepts what the SDK signs, and refuses it on another chain.
    #[test]
    fn the_engine_verifier_accepts_sdk_signatures() {
        for scheme in Scheme::ALL {
            let key = RegisteredKey::from_seed(scheme, &[5; 32]);
            let tx = sign_and_encode(&CHAIN, &register_key_action(&key), 11, &key).unwrap();
            let raw = codec::decode_tx_raw(&tx).unwrap();
            let TxSigner::Registered(signed) = &raw.signer else {
                panic!("version 3 envelope");
            };
            let verify = |chain: &[u8; 32]| {
                crypto::verify_registered(
                    chain,
                    &key.public_key(),
                    signed.signature(),
                    raw.action_type,
                    raw.seq,
                    &raw.payload,
                )
            };
            assert!(verify(&CHAIN).is_ok(), "{scheme:?}");
            assert!(verify(&[1; 32]).is_err(), "{scheme:?}");
        }
    }

    #[test]
    fn register_key_refuses_the_inline_signer() {
        let key = RegisteredKey::from_seed(Scheme::Ed25519, &[4; 32]);
        let err = crate::signer::sign_action(
            &crate::LocalSigner::from_bytes(&[4; 32]),
            &CHAIN,
            &register_key_action(&key),
            1,
        )
        .unwrap_err();
        assert!(err.to_string().contains("version 3"), "{err}");
    }

    #[test]
    fn fn_dsa_derives_one_key_and_never_repeats_a_signature() {
        let key = RegisteredKey::from_seed(Scheme::FnDsa512, &[1; 32]);
        assert_eq!(
            key.public_key(),
            RegisteredKey::from_seed(Scheme::FnDsa512, &[1; 32]).public_key()
        );
        // Every platform must derive this account from this seed.
        assert_eq!(
            hex::encode(key.address().as_bytes()),
            "03a88413ed0f8d18af06456bae90dc507de8de79"
        );
        assert_ne!(key.sign(b"m").unwrap(), key.sign(b"m").unwrap());
    }

    #[test]
    fn ml_dsa_signing_is_deterministic() {
        let key = RegisteredKey::from_seed(Scheme::MlDsa65, &[1; 32]);
        let action = register_key_action(&key);
        assert_eq!(
            sign_and_encode(&CHAIN, &action, 1, &key).unwrap(),
            sign_and_encode(&CHAIN, &action, 1, &key).unwrap()
        );
    }
}
