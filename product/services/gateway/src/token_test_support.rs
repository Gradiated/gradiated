//! A fake verifier: token checks belong to `gradiated-auth` and its vectors.

use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
};

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::{
    test_support::{ORGANIZATION_ID, USER_ID, WORKSPACE_ID},
    token_auth::{
        AccessTokenSwitch, AccessTokenVerifier, AccessTokens, Subject, TokenPrincipal,
        TokenRejection,
    },
};

#[derive(Default)]
pub(crate) struct FakeVerifier {
    answers: Mutex<HashMap<String, Result<TokenPrincipal, TokenRejection>>>,
    calls: AtomicUsize,
}

#[async_trait]
impl AccessTokenVerifier for FakeVerifier {
    async fn verify(
        &self,
        token: &str,
        _received_at: DateTime<Utc>,
    ) -> Result<TokenPrincipal, TokenRejection> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.answers
            .lock()
            .unwrap()
            .get(token)
            .cloned()
            .unwrap_or(Err(TokenRejection::Invalid("token_signature")))
    }
}

pub(crate) struct TokenIssuer {
    pub(crate) verifier: Arc<FakeVerifier>,
    pub(crate) switch: AccessTokenSwitch,
    pub(crate) tokens: Arc<AccessTokens>,
}

impl TokenIssuer {
    pub(crate) fn new(on: bool) -> Self {
        let verifier = Arc::new(FakeVerifier::default());
        let switch = AccessTokenSwitch::default();
        switch.set(on);
        let tokens = Arc::new(
            AccessTokens::new(&config(), verifier.clone(), switch.clone())
                .expect("the worker is ready"),
        );

        Self {
            verifier,
            switch,
            tokens,
        }
    }

    pub(crate) fn token(&self, answer: Result<TokenPrincipal, TokenRejection>) -> String {
        let jws = format!("eyJ.{}.sig", Uuid::now_v7().simple());
        self.verifier
            .answers
            .lock()
            .unwrap()
            .insert(jws.clone(), answer);

        format!("grada_{jws}")
    }

    pub(crate) fn issue(&self, principal: TokenPrincipal) -> String {
        self.token(Ok(principal))
    }

    pub(crate) fn bearer(&self, principal: TokenPrincipal) -> String {
        format!("Bearer {}", self.issue(principal))
    }

    pub(crate) fn verifications(&self) -> usize {
        self.verifier.calls.load(Ordering::SeqCst)
    }
}

pub(crate) const ISSUER: &str = "https://api.gradiated.com";
pub(crate) const INFERENCE: &str = "https://api.gradiated.com/inference";

pub(crate) fn config() -> crate::AccessTokenConfig {
    crate::AccessTokenConfig {
        switch_file: "/nonexistent/access-tokens".into(),
        issuer: ISSUER.to_owned(),
        audience: INFERENCE.to_owned(),
        jwks_url: "http://127.0.0.1:1/api/auth/jwks".to_owned(),
        worker_ready: Some(crate::token_auth::WORKER_CONTRACT.to_owned()),
    }
}

pub(crate) fn member() -> TokenPrincipal {
    TokenPrincipal {
        subject: Subject::User(USER_ID),
        client_id: "grad-cli".to_owned(),
        organization_id: Some(ORGANIZATION_ID),
        workspace_id: Some(WORKSPACE_ID),
        scopes: vec!["inference".to_owned(), "offline_access".to_owned()],
        actor: None,
        issuer: ISSUER.to_owned(),
        audience: INFERENCE.to_owned(),
    }
}

pub(crate) fn service(name: &str, scopes: &[&str]) -> TokenPrincipal {
    TokenPrincipal {
        subject: Subject::Service(name.to_owned()),
        client_id: format!("service:{name}"),
        organization_id: None,
        workspace_id: None,
        scopes: scopes.iter().map(|scope| (*scope).to_owned()).collect(),
        actor: None,
        issuer: ISSUER.to_owned(),
        audience: INFERENCE.to_owned(),
    }
}
