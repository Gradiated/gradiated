//! Test issuers for `grada_` access tokens: real P-256 keys, a JWKS that serves
//! them, and tokens signed exactly as the product API signs them.

use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

use async_trait::async_trait;
use aws_lc_rs::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    access_token::Expected,
    jwks::{JwksError, JwksSource},
};

pub(crate) const ISSUER: &str = "https://api.gradiated.com";
pub(crate) const INFERENCE: &str = "https://api.gradiated.com/inference";
pub(crate) const TRAINING: &str = "https://api.gradiated.com";
/// 2026-12-04T12:00:00Z.
pub(crate) const NOW: i64 = 1_764_849_600;
pub(crate) const USER_ID: Uuid = Uuid::from_u128(0x0198ae5a25297c1a801bdc9d5f876a95);

pub(crate) fn expected() -> Expected {
    Expected {
        issuer: ISSUER.to_owned(),
        audience: INFERENCE.to_owned(),
    }
}

pub(crate) fn encode(value: &Value) -> String {
    URL_SAFE_NO_PAD.encode(serde_json::to_vec(value).unwrap())
}

/// One of the issuer's ES256 signing keys.
pub(crate) struct SigningKey {
    pub(crate) kid: String,
    pair: EcdsaKeyPair,
}

impl SigningKey {
    pub(crate) fn new(kid: &str) -> Self {
        Self {
            kid: kid.to_owned(),
            pair: EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING).unwrap(),
        }
    }

    /// The JWK as better-auth's `jwt()` plugin publishes it.
    pub(crate) fn jwk(&self) -> Value {
        let point = self.pair.public_key().as_ref();
        assert_eq!(point.len(), 65);
        json!({
            "kty": "EC",
            "crv": "P-256",
            "alg": "ES256",
            "kid": self.kid,
            "x": URL_SAFE_NO_PAD.encode(&point[1..33]),
            "y": URL_SAFE_NO_PAD.encode(&point[33..]),
        })
    }

    pub(crate) fn header(&self) -> Value {
        json!({ "alg": "ES256", "typ": "at+jwt", "kid": self.kid })
    }

    pub(crate) fn sign_raw(&self, message: &[u8]) -> Vec<u8> {
        self.pair
            .sign(&SystemRandom::new(), message)
            .unwrap()
            .as_ref()
            .to_vec()
    }

    /// A compact JWS of `claims` under `header`, without the `grada_` prefix.
    pub(crate) fn sign_with(&self, header: &Value, claims: &Value) -> String {
        let signed = format!("{}.{}", encode(header), encode(claims));
        let signature = URL_SAFE_NO_PAD.encode(self.sign_raw(signed.as_bytes()));

        format!("{signed}.{signature}")
    }

    pub(crate) fn sign(&self, claims: &Value) -> String {
        self.sign_with(&self.header(), claims)
    }
}

pub(crate) fn jwks(keys: &[&SigningKey]) -> Vec<u8> {
    serde_json::to_vec(&json!({ "keys": keys.iter().map(|key| key.jwk()).collect::<Vec<_>>() }))
        .unwrap()
}

/// A user token for the inference audience, issued at `iat` for ten minutes.
pub(crate) fn user_claims(iat: i64, organization: Uuid, workspace: Uuid) -> Value {
    json!({
        "iss": ISSUER,
        "aud": INFERENCE,
        "sub": USER_ID.to_string(),
        "client_id": "grad-cli",
        "azp": "grad-cli",
        "scope": "inference offline_access",
        "org": organization.to_string(),
        "ws": workspace.to_string(),
        "sid": "session",
        "jti": "Xk2abc",
        "iat": iat,
        "exp": iat + 600,
    })
}

/// A client-credentials token of `service:<name>`.
pub(crate) fn service_claims(iat: i64, name: &str, scope: &str) -> Value {
    json!({
        "iss": ISSUER,
        "aud": INFERENCE,
        "sub": format!("service:{name}"),
        "client_id": format!("service:{name}"),
        "scope": scope,
        "jti": "Xk2def",
        "iat": iat,
        "exp": iat + 600,
    })
}

/// A JWKS endpoint whose answer a test sets, counting fetches.
#[derive(Clone)]
pub(crate) struct ScriptedJwks {
    answer: Arc<Mutex<Result<Vec<u8>, JwksError>>>,
    fetches: Arc<AtomicUsize>,
}

impl ScriptedJwks {
    pub(crate) fn serving(document: Vec<u8>) -> Self {
        Self {
            answer: Arc::new(Mutex::new(Ok(document))),
            fetches: Arc::new(AtomicUsize::new(0)),
        }
    }

    pub(crate) fn failing() -> Self {
        let source = Self::serving(Vec::new());
        source.fail();
        source
    }

    pub(crate) fn serve(&self, document: Vec<u8>) {
        *self.answer.lock().unwrap() = Ok(document);
    }

    pub(crate) fn fail(&self) {
        *self.answer.lock().unwrap() = Err(JwksError::Unreachable);
    }

    pub(crate) fn fetches(&self) -> usize {
        self.fetches.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl JwksSource for ScriptedJwks {
    async fn fetch(&self) -> Result<Vec<u8>, JwksError> {
        self.fetches.fetch_add(1, Ordering::SeqCst);
        self.answer.lock().unwrap().clone()
    }
}
