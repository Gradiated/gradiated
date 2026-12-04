use super::support::{headers, FailingState, StateChange, StateRead, CHAT_BODY};
use super::*;
use crate::{
    domain::OrganizationStatus,
    test_support::{metadata, TestServingState, ORGANIZATION_ID, USER_ID, WORKSPACE_ID},
    token_auth::{TokenPrincipal, TokenRejection},
    token_test_support::{member, service, TokenIssuer},
};

const REFRESH: &str = "gradr_0123456789abcdefghijklmnopqrstuvwxyz";

fn coordinator(state: Arc<dyn ServingState>, issuer: &TokenIssuer) -> RequestCoordinator {
    RequestCoordinator::new(state).with_access_tokens(issuer.tokens.clone())
}

async fn qualify_with(
    state: Arc<dyn ServingState>,
    issuer: &TokenIssuer,
    headers: &HeaderMap,
) -> Result<QualifiedRequest, GatewayError> {
    let coordinator = coordinator(state, issuer);
    let classified = coordinator
        .classify(
            headers,
            CHAT_BODY,
            metadata().received_at,
            Protocol::OpenAiChat,
        )
        .await?;

    coordinator.qualify(
        metadata(),
        headers,
        classified.hosted,
        CHAT_BODY,
        RequestKind::Chat,
    )
}

async fn as_bearer(
    state: Arc<TestServingState>,
    issuer: &TokenIssuer,
    principal: TokenPrincipal,
) -> Result<QualifiedRequest, GatewayError> {
    let bearer = issuer.bearer(principal);
    qualify_with(state, issuer, &headers(&[("authorization", &bearer)])).await
}

fn calls(state: &TestServingState) -> Vec<&'static str> {
    state.calls.lock().unwrap().clone()
}

#[tokio::test]
async fn a_member_with_the_inference_scope_is_served_in_the_tokens_workspace() {
    let issuer = TokenIssuer::new(true);
    let state = Arc::new(TestServingState::ready());

    let request = as_bearer(state.clone(), &issuer, member()).await.unwrap();

    assert_eq!(
        request.identity,
        AuthenticatedIdentity {
            credential: Credential::AccessToken {
                subject: Subject::User(USER_ID),
                client_id: "grad-cli".to_owned(),
            },
            organization_id: ORGANIZATION_ID,
            workspace_id: WORKSPACE_ID,
        }
    );
    assert_eq!(request.identity.api_key_id(), None);
    assert_eq!(
        calls(&state)[..4],
        ["workspace", "account", "member", "model"],
        "no API-key lookup for a token"
    );
    assert!(state.requested_digests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn with_the_switch_off_tokens_are_todays_invalid_api_key() {
    let off = TokenIssuer::new(false);
    let token = off.issue(member());
    let bearer = format!("Bearer {token}");
    let refresh = format!("Bearer {REFRESH}");
    let shapes: [Vec<(&'static str, &str)>; 6] = [
        vec![("authorization", bearer.as_str())],
        vec![("x-api-key", token.as_str())],
        vec![("x-gradiated-api-key", token.as_str())],
        vec![("authorization", refresh.as_str())],
        vec![("x-api-key", REFRESH)],
        vec![
            ("authorization", bearer.as_str()),
            ("x-api-key", "grad_test"),
        ],
    ];

    for shape in &shapes {
        for configured in [true, false] {
            let state = Arc::new(TestServingState::ready());
            let coordinator = if configured {
                coordinator(state.clone(), &off)
            } else {
                RequestCoordinator::new(state.clone())
            };
            let result = coordinator
                .classify(
                    &headers(shape),
                    CHAT_BODY,
                    metadata().received_at,
                    Protocol::OpenAiChat,
                )
                .await;

            assert_eq!(result.err(), Some(GatewayError::InvalidApiKey), "{shape:?}");
            assert!(calls(&state).is_empty(), "{shape:?}");
        }
    }
    assert_eq!(off.verifications(), 0, "nothing is verified while off");
}

#[tokio::test]
async fn the_switch_is_read_on_every_request() {
    let issuer = TokenIssuer::new(true);
    let state: Arc<dyn ServingState> = Arc::new(TestServingState::ready());
    let bearer = issuer.bearer(member());
    let headers = headers(&[("authorization", &bearer)]);

    assert!(qualify_with(state.clone(), &issuer, &headers).await.is_ok());
    issuer.switch.set(false);
    assert_eq!(
        qualify_with(state.clone(), &issuer, &headers).await.err(),
        Some(GatewayError::InvalidApiKey)
    );
    issuer.switch.set(true);
    assert!(qualify_with(state, &issuer, &headers).await.is_ok());
}

#[tokio::test]
async fn grad_keys_are_served_unchanged_with_tokens_on() {
    let issuer = TokenIssuer::new(true);

    for key_headers in [
        vec![("authorization", "Bearer grad_test")],
        vec![("x-api-key", "grad_test")],
        vec![("x-gradiated-api-key", "grad_test")],
        vec![
            ("authorization", "Bearer grad_test"),
            ("x-gradiated-api-key", "grad_test"),
        ],
    ] {
        let on = Arc::new(TestServingState::ready());
        let off = Arc::new(TestServingState::ready());
        let with_tokens = qualify_with(on.clone(), &issuer, &headers(&key_headers))
            .await
            .unwrap();
        let without = super::support::qualify(
            off.clone(),
            &headers(&key_headers),
            CHAT_BODY,
            RequestKind::Chat,
        )
        .await
        .unwrap();

        assert_eq!(with_tokens.identity, without.identity, "{key_headers:?}");
        assert_eq!(
            with_tokens.identity.api_key_id(),
            Some(crate::test_support::API_KEY_ID)
        );
        assert_eq!(calls(&on), calls(&off), "{key_headers:?}");
        assert_eq!(
            *on.requested_digests.lock().unwrap(),
            *off.requested_digests.lock().unwrap()
        );
    }
    assert_eq!(issuer.verifications(), 0);
}

#[tokio::test]
async fn refused_tokens_never_read_serving_state() {
    let issuer = TokenIssuer::new(true);
    let with = |change: fn(&mut TokenPrincipal)| {
        let mut principal = member();
        change(&mut principal);
        principal
    };

    let cases: Vec<(&str, String, GatewayError)> = vec![
        (
            "unverifiable",
            issuer.token(Err(TokenRejection::Invalid("token_signature"))),
            GatewayError::InvalidAccessToken,
        ),
        (
            "expired",
            issuer.token(Err(TokenRejection::Invalid("token_expired"))),
            GatewayError::InvalidAccessToken,
        ),
        (
            "another audience",
            issuer.token(Err(TokenRejection::Invalid("token_audience"))),
            GatewayError::InvalidAccessToken,
        ),
        (
            "unknown to the verifier",
            "grada_eyJ.never-issued.sig".to_owned(),
            GatewayError::InvalidAccessToken,
        ),
        (
            "empty after the prefix",
            "grada_".to_owned(),
            GatewayError::InvalidAccessToken,
        ),
        (
            "keys unavailable",
            issuer.token(Err(TokenRejection::KeysUnavailable("jwks_unavailable"))),
            GatewayError::ServingStateUnavailable,
        ),
        (
            "no inference scope",
            issuer.issue(with(|principal| {
                principal.scopes = vec!["training".to_owned(), "inference:eval".to_owned()];
            })),
            GatewayError::InsufficientScope,
        ),
        (
            "delegated",
            issuer.issue(with(|principal| {
                principal.actor = Some("service:grad".to_owned());
            })),
            GatewayError::InsufficientScope,
        ),
        (
            "eval token without its workspace",
            issuer.issue(service("grad", &["inference:eval"])),
            GatewayError::invalid_request(Some("x-gradiated-workspace")),
        ),
        (
            "another service",
            issuer.issue(service("inference", &["inference:eval"])),
            GatewayError::InsufficientScope,
        ),
        (
            "service token without the eval scope",
            issuer.issue(service("grad", &["inference"])),
            GatewayError::InsufficientScope,
        ),
        (
            "no workspace",
            issuer.issue(with(|principal| principal.workspace_id = None)),
            GatewayError::InvalidAccessToken,
        ),
        (
            "no organization",
            issuer.issue(with(|principal| principal.organization_id = None)),
            GatewayError::InvalidAccessToken,
        ),
        (
            "empty client_id",
            issuer.issue(with(|principal| principal.client_id = String::new())),
            GatewayError::InvalidAccessToken,
        ),
        (
            "non-ASCII client_id",
            issuer.issue(with(|principal| {
                principal.client_id = "cl\u{e9}".to_owned()
            })),
            GatewayError::InvalidAccessToken,
        ),
        (
            "client_id over 300 characters",
            issuer.issue(with(|principal| principal.client_id = "c".repeat(301))),
            GatewayError::InvalidAccessToken,
        ),
    ];

    for (name, token, expected) in cases {
        let state = Arc::new(TestServingState::ready());
        let bearer = format!("Bearer {token}");
        let result = qualify_with(
            state.clone(),
            &issuer,
            &headers(&[("authorization", &bearer)]),
        )
        .await;

        assert_eq!(result.err(), Some(expected), "{name}");
        assert!(calls(&state).is_empty(), "{name}: {:?}", calls(&state));
    }

    let longest = with(|principal| principal.client_id = "c".repeat(300));
    assert!(
        as_bearer(Arc::new(TestServingState::ready()), &issuer, longest)
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn membership_and_tenant_state_are_checked_per_request() {
    let issuer = TokenIssuer::new(true);
    let cases: [(&str, StateChange, GatewayError); 8] = [
        (
            "removed member",
            |state| state.member = None,
            GatewayError::InvalidAccessToken,
        ),
        (
            "suspended member",
            |state| state.member.as_mut().unwrap().active = false,
            GatewayError::InvalidAccessToken,
        ),
        (
            "member of another organization",
            |state| state.member.as_mut().unwrap().organization_id = Uuid::from_u128(5),
            GatewayError::InvalidAccessToken,
        ),
        (
            "unknown workspace",
            |state| state.workspace = None,
            GatewayError::InvalidAccessToken,
        ),
        (
            "archived workspace",
            |state| state.workspace.as_mut().unwrap().archived_at = Some(metadata().received_at),
            GatewayError::WorkspaceArchived,
        ),
        (
            "suspended organization",
            |state| {
                state.account.as_mut().unwrap().organization_status = OrganizationStatus::Suspended
            },
            GatewayError::OrganizationSuspended,
        ),
        (
            "missing account",
            |state| state.account = None,
            GatewayError::ServingStateUnavailable,
        ),
        (
            "empty prepaid balance",
            |state| state.account.as_mut().unwrap().balance = 0,
            GatewayError::InsufficientBalance,
        ),
    ];

    for (name, change, expected) in cases {
        // As for keys, the model resolves before the hosted balance gate.
        let model_reads = usize::from(expected == GatewayError::InsufficientBalance);
        let mut state = TestServingState::ready();
        change(&mut state);
        let state = Arc::new(state);

        assert_eq!(
            as_bearer(state.clone(), &issuer, member()).await.err(),
            Some(expected),
            "{name}"
        );
        assert_eq!(state.lookups("model"), model_reads, "{name}");
    }
}

#[tokio::test]
async fn a_token_naming_a_workspace_of_another_organization_is_refused() {
    let issuer = TokenIssuer::new(true);
    let mut foreign = member();
    foreign.organization_id = Some(Uuid::from_u128(5));
    let state = Arc::new(TestServingState::ready());

    assert_eq!(
        as_bearer(state.clone(), &issuer, foreign).await.err(),
        Some(GatewayError::InvalidAccessToken)
    );
    assert_eq!(calls(&state), ["workspace"]);
}

#[tokio::test]
async fn a_refresh_token_is_never_a_credential() {
    let issuer = TokenIssuer::new(true);
    let bearer = format!("Bearer {REFRESH}");

    for shape in [
        vec![("authorization", bearer.as_str())],
        vec![("x-api-key", REFRESH)],
        vec![("x-gradiated-api-key", REFRESH)],
        vec![
            ("authorization", "Bearer grad_test"),
            ("x-api-key", REFRESH),
        ],
        vec![
            ("x-gradiated-api-key", "grad_test"),
            ("authorization", bearer.as_str()),
        ],
    ] {
        let state = Arc::new(TestServingState::ready());
        let result = qualify_with(state.clone(), &issuer, &headers(&shape)).await;

        assert_eq!(
            result.err(),
            Some(GatewayError::RefreshTokenNotBearer),
            "{shape:?}"
        );
        assert!(calls(&state).is_empty(), "{shape:?}");
    }
    assert_eq!(issuer.verifications(), 0);
}

#[tokio::test]
async fn the_authorization_bearer_takes_precedence() {
    let issuer = TokenIssuer::new(true);
    let token = issuer.issue(member());
    let bearer = format!("Bearer {token}");

    let state = Arc::new(TestServingState::ready());
    let request = qualify_with(
        state.clone(),
        &issuer,
        &headers(&[
            ("authorization", &bearer),
            ("x-api-key", "grad_other"),
            ("x-gradiated-api-key", "grad_test"),
        ]),
    )
    .await
    .unwrap();
    assert_eq!(request.identity.api_key_id(), None);
    assert_eq!(state.lookups("credential"), 0);

    let state = Arc::new(TestServingState::ready());
    let request = qualify_with(state.clone(), &issuer, &headers(&[("x-api-key", &token)]))
        .await
        .unwrap();
    assert_eq!(request.identity.api_key_id(), None);

    // A key, or anything else, in Authorization keeps the key path, which refuses
    // the token beside it; x-gradiated-api-key only ever holds a key.
    for shape in [
        vec![("authorization", "Bearer grad_test"), ("x-api-key", &token)],
        vec![("x-gradiated-api-key", token.as_str())],
        vec![("authorization", "Basic abc"), ("x-api-key", &token)],
    ] {
        let state = Arc::new(TestServingState::ready());
        let result = qualify_with(state.clone(), &issuer, &headers(&shape)).await;
        assert_eq!(result.err(), Some(GatewayError::InvalidApiKey), "{shape:?}");
        assert!(calls(&state).is_empty(), "{shape:?}");
    }
}

#[tokio::test]
async fn without_signing_keys_tokens_fail_closed_and_keys_are_served() {
    let issuer = TokenIssuer::new(true);
    let token = issuer.token(Err(TokenRejection::KeysUnavailable("jwks_unavailable")));
    let state = Arc::new(TestServingState::ready());

    assert_eq!(
        qualify_with(
            state.clone(),
            &issuer,
            &headers(&[("authorization", &format!("Bearer {token}"))])
        )
        .await
        .err(),
        Some(GatewayError::ServingStateUnavailable)
    );
    assert!(calls(&state).is_empty());

    let key = qualify_with(
        state.clone(),
        &issuer,
        &headers(&[("authorization", "Bearer grad_test")]),
    )
    .await
    .unwrap();
    assert!(key.identity.api_key_id().is_some());
}

#[tokio::test]
async fn a_failed_membership_read_is_retryable() {
    let issuer = TokenIssuer::new(true);
    let state = Arc::new(FailingState::new(
        TestServingState::ready(),
        StateRead::Member,
    ));
    let bearer = issuer.bearer(member());

    assert_eq!(
        qualify_with(state, &issuer, &headers(&[("authorization", &bearer)]))
            .await
            .err(),
        Some(GatewayError::ServingStateUnavailable)
    );
}

#[tokio::test]
async fn a_member_lists_the_models_their_organization_may_see() {
    let issuer = TokenIssuer::new(true);
    let state = Arc::new(TestServingState::ready());
    let bearer = issuer.bearer(member());

    let models = coordinator(state.clone(), &issuer)
        .list_models(
            &headers(&[("authorization", &bearer)]),
            metadata().received_at,
        )
        .await
        .unwrap();

    assert_eq!(models.len(), 1);
    assert_eq!(state.lookups("member"), 1);
}

#[tokio::test]
async fn the_size_cap_counts_the_access_token_prefix() {
    let issuer = TokenIssuer::new(true);
    let longest = format!("grada_{}", "a".repeat(4096 - 6));
    let oversized = format!("grada_{}", "a".repeat(4096 - 5));

    for (token, verified) in [(longest, 1), (oversized, 0)] {
        let state = Arc::new(TestServingState::ready());
        let bearer = format!("Bearer {token}");
        let before = issuer.verifications();
        let result = qualify_with(state, &issuer, &headers(&[("authorization", &bearer)])).await;

        assert_eq!(result.err(), Some(GatewayError::InvalidAccessToken));
        assert_eq!(issuer.verifications() - before, verified, "{}", token.len());
    }
}
