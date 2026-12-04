//! The one place that reads `grada_` and `gradr_` tokens. Verification is the shared
//! `gradiated-auth` library's; the switch file turns acceptance on (`on`) or off.

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::GatewayError;

pub const ACCESS_TOKEN_PREFIX: &str = "grada_";
pub const REFRESH_TOKEN_PREFIX: &str = "gradr_";

pub const SWITCH_POLL_INTERVAL: Duration = Duration::from_secs(5);

pub const INFERENCE_SCOPE: &str = "inference";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TokenKind<'a> {
    Access(&'a str),
    Refresh,
}

pub fn classify(value: &str) -> Option<TokenKind<'_>> {
    if let Some(token) = value.strip_prefix(ACCESS_TOKEN_PREFIX) {
        Some(TokenKind::Access(token))
    } else if value.starts_with(REFRESH_TOKEN_PREFIX) {
        Some(TokenKind::Refresh)
    } else {
        None
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Subject {
    User(Uuid),
    Service(String),
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenPrincipal {
    pub subject: Subject,
    pub client_id: String,
    pub organization_id: Option<Uuid>,
    pub workspace_id: Option<Uuid>,
    pub scopes: Vec<String>,
    pub actor: Option<String>,
}

impl TokenPrincipal {
    pub fn has_scope(&self, scope: &str) -> bool {
        self.scopes.iter().any(|granted| granted == scope)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TokenRejection {
    Invalid(&'static str),
    /// A retryable 503: no keys fetched yet, or the refetch for a new key failed.
    KeysUnavailable(&'static str),
}

#[async_trait]
pub trait AccessTokenVerifier: Send + Sync {
    async fn verify(
        &self,
        // The JWS, without its `grada_` prefix.
        token: &str,
        received_at: DateTime<Utc>,
    ) -> Result<TokenPrincipal, TokenRejection>;
}

#[derive(Clone, Default)]
pub struct AccessTokenSwitch(Arc<AtomicBool>);

impl AccessTokenSwitch {
    pub fn is_on(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }

    pub fn set(&self, on: bool) {
        let was = self.0.swap(on, Ordering::Relaxed);
        if was != on {
            tracing::info!(
                accepting = on,
                event = "access_token_switch",
                "access tokens are {}",
                if on { "accepted" } else { "refused" }
            );
        }
    }

    pub fn read(path: &std::path::Path) -> bool {
        std::fs::read_to_string(path).is_ok_and(|content| content.trim() == "on")
    }

    pub async fn watch(self, path: PathBuf) {
        let mut interval = tokio::time::interval(SWITCH_POLL_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            let path = path.clone();
            let on = tokio::task::spawn_blocking(move || Self::read(&path))
                .await
                .unwrap_or(false);
            self.set(on);
        }
    }
}

pub struct AccessTokens {
    verifier: Arc<dyn AccessTokenVerifier>,
    switch: AccessTokenSwitch,
}

impl AccessTokens {
    pub fn new(verifier: Arc<dyn AccessTokenVerifier>, switch: AccessTokenSwitch) -> Self {
        Self { verifier, switch }
    }

    pub fn accepting(&self) -> bool {
        self.switch.is_on()
    }

    pub async fn verify(
        &self,
        token: &str,
        received_at: DateTime<Utc>,
    ) -> Result<TokenPrincipal, GatewayError> {
        self.verifier
            .verify(token, received_at)
            .await
            .map_err(|rejection| match rejection {
                TokenRejection::Invalid(reason) => denied(reason, GatewayError::InvalidAccessToken),
                TokenRejection::KeysUnavailable(reason) => {
                    denied(reason, GatewayError::ServingStateUnavailable)
                }
            })
    }
}

pub(crate) fn denied(reason: &'static str, error: GatewayError) -> GatewayError {
    crate::diagnostics::limited_warn!(error_code = reason, "access token refused");

    error
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credential_values_are_classified_by_prefix_only() {
        assert_eq!(
            classify("grada_abc.def.ghi"),
            Some(TokenKind::Access("abc.def.ghi"))
        );
        assert_eq!(classify("grada_"), Some(TokenKind::Access("")));
        assert_eq!(classify("gradr_abc"), Some(TokenKind::Refresh));
        for other in [
            "grad_abc",
            "grado_abc",
            "eyJ.e30.sig",
            "sk-ant-x",
            "GRADA_x",
            "",
        ] {
            assert_eq!(classify(other), None, "{other}");
        }
    }

    #[test]
    fn only_on_turns_the_switch_on() {
        let directory = std::env::temp_dir().join(format!("switch-{}", Uuid::now_v7()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("access-tokens");

        assert!(!AccessTokenSwitch::read(&path), "missing file");
        for (content, on) in [
            ("on", true),
            ("on\n", true),
            ("  on  \n", true),
            ("off", false),
            ("ON", false),
            ("true", false),
            ("1", false),
            ("", false),
            ("on off", false),
        ] {
            std::fs::write(&path, content).unwrap();
            assert_eq!(AccessTokenSwitch::read(&path), on, "{content:?}");
        }
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn the_switch_follows_the_file_within_one_poll() {
        let directory = std::env::temp_dir().join(format!("switch-{}", Uuid::now_v7()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("access-tokens");
        std::fs::write(&path, "on").unwrap();
        let switch = AccessTokenSwitch::default();
        let task = tokio::spawn(switch.clone().watch(path.clone()));

        // spawn_blocking runs on real threads: wait for it in real time.
        let settled = |want: bool| {
            let switch = switch.clone();
            async move {
                for _ in 0..200 {
                    if switch.is_on() == want {
                        return true;
                    }
                    tokio::time::advance(Duration::from_millis(1)).await;
                    std::thread::sleep(Duration::from_millis(5));
                }
                false
            }
        };

        assert!(settled(true).await, "read at start");
        std::fs::write(&path, "off").unwrap();
        tokio::time::advance(SWITCH_POLL_INTERVAL).await;
        assert!(settled(false).await, "off within one poll");
        std::fs::write(&path, "on").unwrap();
        tokio::time::advance(SWITCH_POLL_INTERVAL).await;
        assert!(settled(true).await);
        std::fs::remove_file(&path).unwrap();
        tokio::time::advance(SWITCH_POLL_INTERVAL).await;
        assert!(settled(false).await, "a removed file is off");

        task.abort();
        std::fs::remove_dir_all(directory).unwrap();
    }
}
