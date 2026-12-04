use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
};
use serde_json::{json, Value};
use tower::ServiceExt;

use super::*;
use crate::{
    test_support::TestServingState,
    token_auth::TokenRejection,
    token_test_support::{member, TokenIssuer},
};

fn request(method: &str, path: &str, authorization: &str) -> Request<Body> {
    let body = match path {
        "/v1/messages" => {
            r#"{"model":"model-a","max_tokens":16,"messages":[{"role":"user","content":"PRIVATE_PROMPT"}]}"#
        }
        "/v1/responses" => r#"{"model":"model-a","input":"PRIVATE_PROMPT"}"#,
        "/v1/chat/completions" => {
            r#"{"model":"model-a","messages":[{"role":"user","content":"PRIVATE_PROMPT"}]}"#
        }
        _ => "",
    };
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header("authorization", authorization);
    if !body.is_empty() {
        builder = builder.header("content-type", "application/json");
    }

    builder.body(Body::from(body)).unwrap()
}

async fn answer(response: axum::response::Response) -> (StatusCode, Option<String>, Value) {
    let status = response.status();
    let challenge = response
        .headers()
        .get("www-authenticate")
        .map(|value| value.to_str().unwrap().to_owned());
    let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();

    (status, challenge, serde_json::from_slice(&body).unwrap())
}

#[tokio::test]
async fn a_member_lists_models_and_the_token_is_never_logged() {
    let logs = crate::diagnostics::capture::Logs::default();
    let _guard = logs.start();
    let issuer = TokenIssuer::new(true);
    let token = issuer.issue(member());

    let response =
        support::router_with_tokens(Arc::new(TestServingState::ready()), issuer.tokens.clone())
            .oneshot(request("GET", "/v1/models", &format!("Bearer {token}")))
            .await
            .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let logged = serde_json::to_string(&logs.events()).unwrap();
    assert!(!logged.contains(&token[6..]));
}

#[tokio::test]
async fn token_failures_are_rfc_6750_on_every_protocol() {
    let issuer = TokenIssuer::new(true);
    let invalid = issuer.token(Err(TokenRejection::Invalid("token_expired")));
    let unscoped = {
        let mut principal = member();
        principal.scopes = vec!["training".to_owned()];
        issuer.issue(principal)
    };
    let invalid_body = json!({
        "message": "The access token is invalid.",
        "type": "authentication_error",
        "param": null,
        "code": "invalid_token",
    });
    let refresh_body = json!({
        "message": "Refresh tokens are not bearer credentials.",
        "type": "authentication_error",
        "param": null,
        "code": "invalid_token",
    });
    let scope_body = json!({
        "message": "The access token does not grant this request.",
        "type": "permission_error",
        "param": null,
        "code": "insufficient_scope",
    });

    for (token, status, challenge, error) in [
        (
            invalid.as_str(),
            StatusCode::UNAUTHORIZED,
            r#"Bearer error="invalid_token""#,
            &invalid_body,
        ),
        (
            "gradr_0123456789abcdefghijklmnopqrstuvwxyz",
            StatusCode::UNAUTHORIZED,
            r#"Bearer error="invalid_token""#,
            &refresh_body,
        ),
        (
            unscoped.as_str(),
            StatusCode::FORBIDDEN,
            r#"Bearer error="insufficient_scope""#,
            &scope_body,
        ),
    ] {
        for (method, path) in [
            ("POST", "/v1/chat/completions"),
            ("POST", "/v1/messages"),
            ("POST", "/v1/responses"),
            ("GET", "/v1/models"),
        ] {
            let state = Arc::new(TestServingState::ready());
            let response = support::router_with_tokens(state.clone(), issuer.tokens.clone())
                .oneshot(request(method, path, &format!("Bearer {token}")))
                .await
                .unwrap();
            let (got_status, got_challenge, body) = answer(response).await;

            assert_eq!(got_status, status, "{path} {}", error["code"]);
            assert_eq!(got_challenge.as_deref(), Some(challenge), "{path}");
            let expected = if path == "/v1/messages" {
                json!({ "type": "error", "error": error })
            } else {
                json!({ "error": error })
            };
            assert_eq!(body, expected, "{path}");
            assert!(state.calls.lock().unwrap().is_empty(), "{path}");
        }
    }
}

#[tokio::test]
async fn a_refused_token_logs_its_reason_but_no_token_or_prompt() {
    let logs = crate::diagnostics::capture::Logs::default();
    let _guard = logs.start();
    let issuer = TokenIssuer::new(true);
    let token = issuer.token(Err(TokenRejection::Invalid("token_expired")));

    let response =
        support::router_with_tokens(Arc::new(TestServingState::ready()), issuer.tokens.clone())
            .oneshot(request(
                "POST",
                "/v1/chat/completions",
                &format!("Bearer {token}"),
            ))
            .await
            .unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let events = logs.events();
    assert!(events
        .iter()
        .any(|event| event["fields"]["error_code"] == "token_expired"));
    let logged = serde_json::to_string(&events).unwrap();
    assert!(!logged.contains(&token[6..]));
    assert!(!logged.contains("PRIVATE_PROMPT"));
}
