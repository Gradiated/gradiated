use super::support::{headers, StateChange, CHAT_BODY};
use super::*;
use crate::{
    domain::{OrganizationKind, OrganizationStatus},
    test_support::{metadata, TestServingState, ORGANIZATION_ID, WORKSPACE_ID},
    token_test_support::{member, service, TokenIssuer},
};

fn eval_token(issuer: &TokenIssuer) -> String {
    format!(
        "Bearer {}",
        issuer.issue(service("grad", &["inference:eval"]))
    )
}

async fn qualify_eval(
    state: Arc<TestServingState>,
    issuer: &TokenIssuer,
    extra: &[(&'static str, &str)],
) -> Result<QualifiedRequest, GatewayError> {
    let bearer = eval_token(issuer);
    let workspace = WORKSPACE_ID.to_string();
    let mut pairs = vec![
        ("authorization", bearer.as_str()),
        ("x-gradiated-workspace", workspace.as_str()),
        ("x-gradiated-source", "eval"),
    ];
    for (name, value) in extra {
        pairs.retain(|(existing, _)| existing != name);
        pairs.push((name, value));
    }
    let headers = headers(&pairs);
    let coordinator = RequestCoordinator::new(state).with_access_tokens(issuer.tokens.clone());
    let classified = coordinator
        .classify(
            &headers,
            CHAT_BODY,
            metadata().received_at,
            Protocol::OpenAiChat,
        )
        .await?;

    coordinator.qualify(
        metadata(),
        &headers,
        classified.hosted,
        CHAT_BODY,
        RequestKind::Chat,
    )
}

#[tokio::test]
async fn grads_eval_token_bills_the_named_workspace_on_the_eval_lane() {
    let issuer = TokenIssuer::new(true);
    let state = Arc::new(TestServingState::ready());

    let request = qualify_eval(
        state.clone(),
        &issuer,
        &[("x-gradiated-eval-id", "ev_abc123")],
    )
    .await
    .unwrap();

    assert_eq!(
        request.identity,
        AuthenticatedIdentity {
            credential: Credential::AccessToken {
                subject: Subject::Service("grad".to_owned()),
                client_id: "service:grad".to_owned(),
            },
            organization_id: ORGANIZATION_ID,
            workspace_id: WORKSPACE_ID,
        }
    );
    assert!(request.identity.is_eval());
    assert!(request.request.eval_lane);
    assert_eq!(
        request.request.runtime_priority(),
        crate::request::EVAL_RUNTIME_PRIORITY
    );
    // No member check: a service token has no user.
    assert_eq!(
        state.calls.lock().unwrap()[..3],
        ["workspace", "account", "model"]
    );
}

/// A case name, extra headers, a state change and the expected error.
type EvalCase = (
    &'static str,
    &'static [(&'static str, &'static str)],
    StateChange,
    GatewayError,
);

#[tokio::test]
async fn the_eval_lane_needs_a_customer_workspace() {
    let issuer = TokenIssuer::new(true);
    let bad_workspace = GatewayError::invalid_request(Some("x-gradiated-workspace"));
    let cases: [EvalCase; 8] = [
        (
            "no workspace header",
            &[("x-gradiated-workspace", "")],
            |_| {},
            bad_workspace.clone(),
        ),
        (
            "malformed workspace",
            &[("x-gradiated-workspace", "workspace")],
            |_| {},
            bad_workspace.clone(),
        ),
        (
            "unknown workspace",
            &[],
            |state| state.workspace = None,
            bad_workspace.clone(),
        ),
        (
            "distribution channel",
            &[],
            |state| {
                state.account.as_mut().unwrap().organization_kind =
                    OrganizationKind::DistributionChannel
            },
            bad_workspace.clone(),
        ),
        (
            "archived workspace",
            &[],
            |state| state.workspace.as_mut().unwrap().archived_at = Some(metadata().received_at),
            GatewayError::WorkspaceArchived,
        ),
        (
            "suspended organization",
            &[],
            |state| {
                state.account.as_mut().unwrap().organization_status = OrganizationStatus::Suspended
            },
            GatewayError::OrganizationSuspended,
        ),
        (
            "malformed eval id",
            &[("x-gradiated-eval-id", "not an eval id")],
            |_| {},
            GatewayError::invalid_request(Some("x-gradiated-eval-id")),
        ),
        (
            "another prefix",
            &[("x-gradiated-eval-id", "run_abc123")],
            |_| {},
            GatewayError::invalid_request(Some("x-gradiated-eval-id")),
        ),
    ];

    for (name, extra, change, expected) in cases {
        let mut state = TestServingState::ready();
        change(&mut state);
        let result = qualify_eval(Arc::new(state), &issuer, extra).await;

        assert_eq!(result.err(), Some(expected), "{name}");
    }
}

#[tokio::test]
async fn only_grads_eval_scope_reaches_the_eval_lane() {
    let issuer = TokenIssuer::new(true);
    let workspace = WORKSPACE_ID.to_string();

    for principal in [
        service("grad", &["inference", "training"]),
        service("inference", &["inference:eval"]),
        service("api", &["inference:eval"]),
    ] {
        let state = Arc::new(TestServingState::ready());
        let bearer = issuer.bearer(principal.clone());
        let coordinator =
            RequestCoordinator::new(state.clone()).with_access_tokens(issuer.tokens.clone());
        let result = coordinator
            .classify(
                &headers(&[
                    ("authorization", &bearer),
                    ("x-gradiated-workspace", &workspace),
                ]),
                CHAT_BODY,
                metadata().received_at,
                Protocol::OpenAiChat,
            )
            .await;

        assert_eq!(
            result.err(),
            Some(GatewayError::InsufficientScope),
            "{principal:?}"
        );
        assert!(state.calls.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn users_and_keys_stay_on_the_standard_lane_whatever_they_send() {
    let issuer = TokenIssuer::new(true);
    let other = Uuid::from_u128(77).to_string();
    let mut eval_scoped = member();
    eval_scoped.scopes.push("inference:eval".to_owned());

    for authorization in [
        "Bearer grad_test".to_owned(),
        issuer.bearer(member()),
        issuer.bearer(eval_scoped),
    ] {
        let state = Arc::new(TestServingState::ready());
        let coordinator =
            RequestCoordinator::new(state.clone()).with_access_tokens(issuer.tokens.clone());
        let headers = headers(&[
            ("authorization", &authorization),
            ("x-gradiated-source", "eval"),
            ("x-gradiated-workspace", &other),
        ]);
        let classified = coordinator
            .classify(
                &headers,
                CHAT_BODY,
                metadata().received_at,
                Protocol::OpenAiChat,
            )
            .await
            .unwrap();
        let request = coordinator
            .qualify(
                metadata(),
                &headers,
                classified.hosted,
                CHAT_BODY,
                RequestKind::Chat,
            )
            .unwrap();

        assert!(!request.identity.is_eval());
        assert!(!request.request.eval_lane);
        assert_eq!(request.identity.workspace_id, WORKSPACE_ID);
    }
}

#[tokio::test]
async fn with_the_switch_off_an_eval_token_is_todays_invalid_api_key() {
    let issuer = TokenIssuer::new(false);
    let state = Arc::new(TestServingState::ready());

    assert_eq!(
        qualify_eval(state.clone(), &issuer, &[]).await.err(),
        Some(GatewayError::InvalidApiKey)
    );
    assert!(state.calls.lock().unwrap().is_empty());
}
