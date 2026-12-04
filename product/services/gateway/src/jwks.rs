//! The product API's signing keys, from its JWKS (`/api/auth/jwks`).
//!
//! Fetched at start, refreshed every 10 minutes in the background (every 30 s
//! after a failure), refetched on an unknown `kid` at most every 30 s, and the
//! last good set is kept through any failure (docs/AUTH_TOKENS.md §4 step 4).
//! Until a set was ever fetched, every access token fails closed; `grad_` keys
//! never read this.
//!
//! The set holds exactly the keys the issuer publishes. The issuer keeps a rotated
//! key in its JWKS for its 30-day grace, so tokens signed just before a rotation
//! keep verifying; a key the issuer removes stops verifying at the next refresh.

use std::{
    collections::HashMap,
    sync::{Arc, RwLock},
    time::Duration,
};

use async_trait::async_trait;
use aws_lc_rs::signature::{ParsedPublicKey, ECDSA_P256_SHA256_FIXED};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::Deserialize;
use thiserror::Error;
use tokio::time::Instant;

pub const REFRESH_INTERVAL: Duration = Duration::from_secs(600);
pub const RETRY_INTERVAL: Duration = Duration::from_secs(30);
/// An unknown `kid` refetches at most this often, so made-up `kid`s cannot drive load.
pub const UNKNOWN_KID_REFETCH_INTERVAL: Duration = Duration::from_secs(30);
const FETCH_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_DOCUMENT_BYTES: usize = 256 * 1024;
const MAX_KEYS: usize = 32;

/// The key a token's `kid` names.
pub enum KeyLookup<'a> {
    Found(&'a ParsedPublicKey),
    /// A set is known and does not hold it.
    Unknown,
    /// No set was ever fetched, or the refetch this `kid` asked for failed.
    Unavailable,
}

#[derive(Clone, Copy, Debug, Error, Eq, PartialEq)]
pub enum JwksError {
    #[error("the JWKS request failed")]
    Unreachable,
    #[error("the JWKS answered with an error status")]
    Status,
    #[error("the JWKS document is too large")]
    TooLarge,
    #[error("the JWKS document is not a key set")]
    Malformed,
    #[error("the JWKS names one kid twice")]
    DuplicateKid,
    #[error("the JWKS holds no ES256 signing key")]
    NoSigningKey,
}

impl JwksError {
    pub fn diagnostic_code(self) -> &'static str {
        match self {
            Self::Unreachable => "jwks_unreachable",
            Self::Status => "jwks_status",
            Self::TooLarge => "jwks_too_large",
            Self::Malformed => "jwks_malformed",
            Self::DuplicateKid => "jwks_duplicate_kid",
            Self::NoSigningKey => "jwks_no_signing_key",
        }
    }
}

#[derive(Deserialize)]
struct Document {
    keys: Vec<serde_json::Map<String, serde_json::Value>>,
}

/// The ES256 (P-256) signing keys of one JWKS document, by `kid`.
pub struct KeySet {
    keys: HashMap<String, ParsedPublicKey>,
}

impl KeySet {
    /// Keeps only EC P-256 keys usable for ES256 signatures; other keys (another
    /// algorithm, encryption keys) are skipped. A document whose keys collide on
    /// `kid`, or that holds no usable key, is refused whole.
    pub fn parse(document: &[u8]) -> Result<Self, JwksError> {
        if document.len() > MAX_DOCUMENT_BYTES {
            return Err(JwksError::TooLarge);
        }
        let document: Document =
            serde_json::from_slice(document).map_err(|_| JwksError::Malformed)?;
        if document.keys.len() > MAX_KEYS {
            return Err(JwksError::TooLarge);
        }

        let mut keys = HashMap::new();
        let mut kids = std::collections::HashSet::new();
        for key in &document.keys {
            let text = |name: &str| key.get(name).and_then(serde_json::Value::as_str);
            let Some(kid) = text("kid").filter(|kid| !kid.is_empty()) else {
                continue;
            };
            // Any two keys with one kid make the document ambiguous, whatever their type.
            if !kids.insert(kid.to_owned()) {
                return Err(JwksError::DuplicateKid);
            }
            let usable = text("kty") == Some("EC")
                && text("crv") == Some("P-256")
                && text("alg").is_none_or(|alg| alg == "ES256")
                && text("use").is_none_or(|usage| usage == "sig");
            if !usable {
                continue;
            }
            let coordinate = |name: &str| {
                text(name)
                    .and_then(|value| URL_SAFE_NO_PAD.decode(value).ok())
                    .filter(|bytes| bytes.len() == 32)
            };
            let (Some(x), Some(y)) = (coordinate("x"), coordinate("y")) else {
                continue;
            };
            let mut point = Vec::with_capacity(65);
            point.push(0x04);
            point.extend_from_slice(&x);
            point.extend_from_slice(&y);
            // Rejects points that are not on the curve.
            let Ok(parsed) = ParsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, point) else {
                continue;
            };
            keys.insert(kid.to_owned(), parsed);
        }

        if keys.is_empty() {
            return Err(JwksError::NoSigningKey);
        }

        Ok(Self { keys })
    }

    pub fn get(&self, kid: &str) -> Option<&ParsedPublicKey> {
        self.keys.get(kid)
    }

    pub fn len(&self) -> usize {
        self.keys.len()
    }

    pub fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }
}

#[async_trait]
pub trait JwksSource: Send + Sync {
    async fn fetch(&self) -> Result<Vec<u8>, JwksError>;
}

/// The product API's JWKS over HTTP, from its in-cluster URL.
pub struct HttpJwksSource {
    client: reqwest::Client,
    url: String,
}

impl HttpJwksSource {
    pub fn new(url: String) -> Result<Self, reqwest::Error> {
        let client = reqwest::Client::builder()
            .timeout(FETCH_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()?;

        Ok(Self { client, url })
    }
}

#[async_trait]
impl JwksSource for HttpJwksSource {
    async fn fetch(&self) -> Result<Vec<u8>, JwksError> {
        let mut response = self
            .client
            .get(&self.url)
            .header("accept", "application/json")
            .send()
            .await
            .map_err(|_| JwksError::Unreachable)?;
        if !response.status().is_success() {
            return Err(JwksError::Status);
        }

        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| JwksError::Unreachable)? {
            if body.len() + chunk.len() > MAX_DOCUMENT_BYTES {
                return Err(JwksError::TooLarge);
            }
            body.extend_from_slice(&chunk);
        }

        Ok(body)
    }
}

/// The keys a request verifies against: a snapshot, plus whether the refetch
/// its `kid` asked for failed.
pub struct Keys {
    set: Option<Arc<KeySet>>,
    refetch_failed: bool,
}

impl Keys {
    pub fn lookup(&self, kid: &str) -> KeyLookup<'_> {
        match &self.set {
            None => KeyLookup::Unavailable,
            Some(set) => match set.get(kid) {
                Some(key) => KeyLookup::Found(key),
                None if self.refetch_failed => KeyLookup::Unavailable,
                None => KeyLookup::Unknown,
            },
        }
    }
}

pub struct Jwks {
    source: Arc<dyn JwksSource>,
    current: RwLock<Option<Arc<KeySet>>>,
    /// When an unknown `kid` last refetched; held during that refetch, so
    /// concurrent requests for the same new key wait for one fetch.
    last_refetch: tokio::sync::Mutex<Option<Instant>>,
}

impl Jwks {
    pub fn new(source: Arc<dyn JwksSource>) -> Arc<Self> {
        Arc::new(Self {
            source,
            current: RwLock::new(None),
            last_refetch: tokio::sync::Mutex::new(None),
        })
    }

    fn snapshot(&self) -> Option<Arc<KeySet>> {
        self.current
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// Whether a key set was ever fetched.
    pub fn is_loaded(&self) -> bool {
        self.snapshot().is_some()
    }

    /// Fetches and installs a new set; on failure the last good set stays.
    pub async fn refresh(&self) -> Result<(), JwksError> {
        let result = async {
            let document = self.source.fetch().await?;
            KeySet::parse(&document)
        }
        .await;

        match result {
            Ok(set) => {
                let count = set.len();
                *self
                    .current
                    .write()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(Arc::new(set));
                tracing::debug!(keys = count, "access token signing keys refreshed");
                Ok(())
            }
            Err(error) => {
                crate::diagnostics::limited_warn!(
                    error_code = error.diagnostic_code(),
                    keys_loaded = self.is_loaded(),
                    "access token signing keys were not refreshed"
                );
                Err(error)
            }
        }
    }

    /// The background task: fetch now, then every 10 minutes, or every 30 s while
    /// fetches fail.
    pub async fn run(self: Arc<Self>) {
        loop {
            let wait = match self.refresh().await {
                Ok(()) => REFRESH_INTERVAL,
                Err(_) => RETRY_INTERVAL,
            };
            tokio::time::sleep(wait).await;
        }
    }

    /// The keys to verify a token signed with `kid`. An unknown `kid` refetches
    /// the set first, at most once per [`UNKNOWN_KID_REFETCH_INTERVAL`].
    pub async fn keys_for(&self, kid: &str) -> Keys {
        let known =
            |set: &Option<Arc<KeySet>>| set.as_ref().is_some_and(|set| set.get(kid).is_some());
        let set = self.snapshot();
        if known(&set) {
            return Keys {
                set,
                refetch_failed: false,
            };
        }

        let mut last = self.last_refetch.lock().await;
        // Another request may have fetched this key while this one waited.
        let set = self.snapshot();
        if known(&set) || last.is_some_and(|last| last.elapsed() < UNKNOWN_KID_REFETCH_INTERVAL) {
            return Keys {
                set,
                refetch_failed: false,
            };
        }

        *last = Some(Instant::now());
        let refetch_failed = self.refresh().await.is_err();

        Keys {
            set: self.snapshot(),
            refetch_failed,
        }
    }
}

#[cfg(test)]
#[path = "jwks_tests.rs"]
mod tests;
