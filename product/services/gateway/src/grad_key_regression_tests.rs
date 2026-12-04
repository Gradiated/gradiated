//! The public answer and serving-state reads for every credential shape a client sends.

use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
};
use serde_json::{json, Value};
use tower::ServiceExt;

use super::*;
use crate::{
    domain::OrganizationStatus,
    test_support::{metadata, TestServingState},
};

const CHAT: &str = r#"{"model":"model-a","messages":[{"role":"user","content":"hello"}]}"#;
const MESSAGES: &str =
    r#"{"model":"model-a","max_tokens":16,"messages":[{"role":"user","content":"hello"}]}"#;
const RESPONSES: &str = r#"{"model":"model-a","input":"hello"}"#;

/// Header `{"alg":"ES256","typ":"at+jwt","kid":"k"}`, an unverifiable signature.
const ACCESS_TOKEN: &str =
    "grada_eyJhbGciOiJFUzI1NiIsInR5cCI6ImF0K2p3dCIsImtpZCI6ImsifQ.eyJzdWIiOiJ1In0.c2ln";
const REFRESH_TOKEN: &str = "gradr_0123456789abcdefghijklmnopqrstuvwxyzABCD";
const BARE_JWT: &str =
    "eyJhbGciOiJFUzI1NiIsInR5cCI6ImF0K2p3dCIsImtpZCI6ImsifQ.eyJzdWIiOiJ1In0.c2ln";

#[derive(Clone, Copy, Debug)]
enum Route {
    Chat,
    Messages,
    Responses,
    Models,
}

const ROUTES: [Route; 4] = [
    Route::Chat,
    Route::Messages,
    Route::Responses,
    Route::Models,
];

impl Route {
    fn request(self, headers: &[(&str, &str)]) -> Request<Body> {
        let (method, path, body) = match self {
            Self::Chat => ("POST", "/v1/chat/completions", CHAT),
            Self::Messages => ("POST", "/v1/messages", MESSAGES),
            Self::Responses => ("POST", "/v1/responses", RESPONSES),
            Self::Models => ("GET", "/v1/models", ""),
        };
        let mut request = Request::builder().method(method).uri(path);
        if !body.is_empty() {
            request = request.header("content-type", "application/json");
        }
        for (name, value) in headers {
            request = request.header(*name, *value);
        }

        request.body(Body::from(body)).unwrap()
    }

    fn error(self, message: &str, kind: &str, code: &str) -> Value {
        let error = json!({ "message": message, "type": kind, "param": null, "code": code });
        match self {
            Self::Messages => json!({ "type": "error", "error": error }),
            Self::Chat | Self::Responses | Self::Models => json!({ "error": error }),
        }
    }
}

struct Answer {
    status: StatusCode,
    body: Value,
    headers: axum::http::HeaderMap,
}

async fn send(state: Arc<TestServingState>, route: Route, headers: &[(&str, &str)]) -> Answer {
    send_through(support::router_for(true, state), route, headers).await
}

async fn send_through(router: axum::Router, route: Route, headers: &[(&str, &str)]) -> Answer {
    let response = router.oneshot(route.request(headers)).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();

    Answer {
        status,
        body: serde_json::from_slice(&body).unwrap_or(Value::Null),
        headers,
    }
}

fn invalid_api_key(route: Route) -> Value {
    route.error(
        "The API key is invalid.",
        "authentication_error",
        "invalid_api_key",
    )
}

#[tokio::test]
async fn every_credential_that_is_not_a_known_grad_key_is_todays_invalid_api_key() {
    let bearer_access = format!("Bearer {ACCESS_TOKEN}");
    let bearer_refresh = format!("Bearer {REFRESH_TOKEN}");
    let bearer_jwt = format!("Bearer {BARE_JWT}");
    let shapes: Vec<(&str, Vec<(&str, &str)>)> = vec![
        ("no credential", vec![]),
        (
            "basic scheme",
            vec![("authorization", "Basic grad_example")],
        ),
        ("empty bearer", vec![("authorization", "Bearer ")]),
        ("provider key", vec![("authorization", "Bearer sk-proj-a")]),
        (
            "access token bearer",
            vec![("authorization", &bearer_access)],
        ),
        ("access token x-api-key", vec![("x-api-key", ACCESS_TOKEN)]),
        (
            "access token workspace header",
            vec![("x-gradiated-api-key", ACCESS_TOKEN)],
        ),
        (
            "refresh token bearer",
            vec![("authorization", &bearer_refresh)],
        ),
        (
            "refresh token x-api-key",
            vec![("x-api-key", REFRESH_TOKEN)],
        ),
        ("bare JWT bearer", vec![("authorization", &bearer_jwt)]),
        (
            "grado_ token",
            vec![("authorization", "Bearer grado_abc.def")],
        ),
        (
            "access token beside a key",
            vec![
                ("authorization", &bearer_access),
                ("x-api-key", "grad_example"),
            ],
        ),
        (
            "key beside an access token",
            vec![
                ("authorization", "Bearer grad_example"),
                ("x-api-key", ACCESS_TOKEN),
            ],
        ),
        (
            "refresh token beside a key",
            vec![
                ("x-gradiated-api-key", "grad_example"),
                ("authorization", &bearer_refresh),
            ],
        ),
        (
            "conflicting keys",
            vec![
                ("authorization", "Bearer grad_example"),
                ("x-api-key", "grad_other"),
            ],
        ),
    ];

    for route in ROUTES {
        for (name, headers) in &shapes {
            let state = Arc::new(TestServingState::ready());
            let answer = send(state.clone(), route, headers).await;

            assert_eq!(answer.status, StatusCode::UNAUTHORIZED, "{route:?} {name}");
            assert_eq!(answer.body, invalid_api_key(route), "{route:?} {name}");
            assert!(
                !answer.headers.contains_key("www-authenticate"),
                "{route:?} {name}"
            );
            assert!(
                !answer.headers.contains_key("retry-after"),
                "{route:?} {name}"
            );
            assert!(
                state.calls.lock().unwrap().is_empty(),
                "{route:?} {name}: no serving-state read"
            );
        }
    }
}

type Change = fn(&mut TestServingState);
type StateCase = (
    &'static str,
    Change,
    StatusCode,
    &'static str,
    &'static str,
    &'static str,
    &'static [&'static str],
);

#[tokio::test]
async fn grad_key_state_failures_keep_their_public_answers() {
    state_failures_keep_their_public_answers(false).await;
}

#[tokio::test]
async fn grad_key_state_failures_keep_their_public_answers_with_tokens_on() {
    state_failures_keep_their_public_answers(true).await;
}

async fn state_failures_keep_their_public_answers(tokens_on: bool) {
    let issuer = crate::token_test_support::TokenIssuer::new(tokens_on);
    let cases: [StateCase; 8] = [
        (
            "unknown key",
            |state| state.credential = None,
            StatusCode::UNAUTHORIZED,
            "The API key is invalid.",
            "authentication_error",
            "invalid_api_key",
            &["credential"],
        ),
        (
            "revoked key",
            |state| state.credential.as_mut().unwrap().revoked_at = Some(metadata().received_at),
            StatusCode::UNAUTHORIZED,
            "The API key is invalid.",
            "authentication_error",
            "invalid_api_key",
            &["credential"],
        ),
        (
            "expired key",
            |state| state.credential.as_mut().unwrap().expires_at = Some(metadata().received_at),
            StatusCode::UNAUTHORIZED,
            "The API key is invalid.",
            "authentication_error",
            "invalid_api_key",
            &["credential"],
        ),
        (
            "archived workspace",
            |state| state.workspace.as_mut().unwrap().archived_at = Some(metadata().received_at),
            StatusCode::FORBIDDEN,
            "The workspace is archived.",
            "permission_error",
            "workspace_archived",
            &["credential", "workspace", "account"],
        ),
        (
            "suspended organization",
            |state| {
                state.account.as_mut().unwrap().organization_status = OrganizationStatus::Suspended
            },
            StatusCode::FORBIDDEN,
            "The organization is suspended.",
            "permission_error",
            "organization_suspended",
            &["credential", "workspace", "account"],
        ),
        (
            "missing workspace",
            |state| state.workspace = None,
            StatusCode::SERVICE_UNAVAILABLE,
            "Required serving state is unavailable.",
            "api_error",
            "serving_state_unavailable",
            &["credential", "workspace"],
        ),
        (
            "missing account",
            |state| state.account = None,
            StatusCode::SERVICE_UNAVAILABLE,
            "Required serving state is unavailable.",
            "api_error",
            "serving_state_unavailable",
            &["credential", "workspace", "account"],
        ),
        (
            "empty prepaid balance",
            |state| state.account.as_mut().unwrap().balance = 0,
            StatusCode::PAYMENT_REQUIRED,
            "The prepaid balance is insufficient.",
            "invalid_request_error",
            "insufficient_balance",
            &["credential", "workspace", "account"],
        ),
    ];

    for header in [
        ("authorization", "Bearer grad_example"),
        ("x-api-key", "grad_example"),
        ("x-gradiated-api-key", "grad_example"),
    ] {
        for route in ROUTES {
            for (name, change, status, message, kind, code, reads) in &cases {
                let mut state = TestServingState::ready();
                change(&mut state);
                let state = Arc::new(state);
                let router = if tokens_on {
                    support::router_with_tokens(state.clone(), issuer.tokens.clone())
                } else {
                    support::router_for(true, state.clone())
                };
                let answer = send_through(router, route, &[header]).await;

                assert_eq!(answer.status, *status, "{route:?} {header:?} {name}");
                assert_eq!(
                    answer.body,
                    route.error(message, kind, code),
                    "{route:?} {header:?} {name}"
                );
                let calls = state.calls.lock().unwrap().clone();
                let mut expected = reads.to_vec();
                // A request's model resolves before the hosted balance gate.
                if *code == "insufficient_balance" && !matches!(route, Route::Models) {
                    expected.push("model");
                }
                assert_eq!(calls, expected, "{route:?} {header:?} {name}");
                assert_eq!(
                    *state.requested_digests.lock().unwrap(),
                    // sha256("grad_example")
                    ["8c56ca6429a5b2f63cfc1fb8708a52a5b5d61b199680507e42a17de2c2deada3"],
                    "{route:?} {header:?} {name}"
                );
            }
        }
    }
}

#[tokio::test]
async fn a_valid_grad_key_is_served_as_today() {
    let state = Arc::new(TestServingState::ready());
    let answer = send(
        state.clone(),
        Route::Models,
        &[("authorization", "Bearer grad_example")],
    )
    .await;

    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(
        *state.calls.lock().unwrap(),
        ["credential", "workspace", "account", "models"]
    );
}

#[tokio::test]
async fn key_only_shapes_keep_their_answers_with_tokens_on() {
    let issuer = crate::token_test_support::TokenIssuer::new(true);
    let oversized = format!("Bearer grad_{}", "a".repeat(4096));
    let bearer_jwt = format!("Bearer {BARE_JWT}");
    let shapes: Vec<(&str, Vec<(&str, &str)>)> = vec![
        ("no credential", vec![]),
        (
            "basic scheme",
            vec![("authorization", "Basic grad_example")],
        ),
        ("empty bearer", vec![("authorization", "Bearer ")]),
        ("provider key", vec![("authorization", "Bearer sk-proj-a")]),
        ("bare JWT bearer", vec![("authorization", &bearer_jwt)]),
        (
            "grado_ token",
            vec![("authorization", "Bearer grado_abc.def")],
        ),
        ("oversized key", vec![("authorization", &oversized)]),
        (
            "conflicting keys",
            vec![
                ("authorization", "Bearer grad_example"),
                ("x-api-key", "grad_other"),
            ],
        ),
        (
            "conflicting duplicate header",
            vec![("x-api-key", "grad_example"), ("x-api-key", "grad_other")],
        ),
    ];

    for route in ROUTES {
        for (name, headers) in &shapes {
            let state = Arc::new(TestServingState::ready());
            let router = support::router_with_tokens(state.clone(), issuer.tokens.clone());
            let answer = send_through(router, route, headers).await;

            assert_eq!(answer.status, StatusCode::UNAUTHORIZED, "{route:?} {name}");
            assert_eq!(answer.body, invalid_api_key(route), "{route:?} {name}");
            assert!(
                !answer.headers.contains_key("www-authenticate"),
                "{route:?} {name}"
            );
            assert!(state.calls.lock().unwrap().is_empty(), "{route:?} {name}");
        }
    }

    let state = Arc::new(TestServingState::ready());
    let router = support::router_with_tokens(state.clone(), issuer.tokens.clone());
    let request = Request::builder()
        .method("GET")
        .uri("/v1/models")
        .header(
            "x-api-key",
            axum::http::HeaderValue::from_bytes(b"grad_\xff").unwrap(),
        )
        .body(Body::empty())
        .unwrap();
    let response = router.oneshot(request).await.unwrap();
    assert_eq!(
        response.status(),
        StatusCode::UNAUTHORIZED,
        "non-ASCII header"
    );
    assert!(state.calls.lock().unwrap().is_empty());
    assert_eq!(issuer.verifications(), 0);
}
