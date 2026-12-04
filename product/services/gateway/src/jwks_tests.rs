//! JWKS parsing, rotation and outage behaviour, on paused time.

use std::time::Duration;

use serde_json::json;

use super::*;
use crate::token_test_support::{jwks, ScriptedJwks, SigningKey};

fn document(keys: serde_json::Value) -> Vec<u8> {
    serde_json::to_vec(&json!({ "keys": keys })).unwrap()
}

fn found(keys: &Keys, kid: &str) -> bool {
    matches!(keys.lookup(kid), KeyLookup::Found(_))
}

#[test]
fn parses_the_es256_keys_better_auth_publishes() {
    let current = SigningKey::new("current");
    let retired = SigningKey::new("retired");
    let set = KeySet::parse(&jwks(&[&current, &retired])).unwrap();

    assert_eq!(set.len(), 2);
    assert!(set.get("current").is_some() && set.get("retired").is_some());
    assert!(set.get("other").is_none());
}

#[test]
fn keys_that_cannot_sign_es256_are_skipped() {
    let good = SigningKey::new("good");
    let mut wrong_curve = SigningKey::new("p384").jwk();
    wrong_curve["crv"] = json!("P-384");
    let mut wrong_alg = SigningKey::new("rs").jwk();
    wrong_alg["alg"] = json!("RS256");
    let mut encryption = SigningKey::new("enc").jwk();
    encryption["use"] = json!("enc");
    let mut off_curve = SigningKey::new("off").jwk();
    off_curve["y"] = off_curve["x"].clone();
    let mut short = SigningKey::new("short").jwk();
    short["x"] = json!("AAAA");
    let mut no_alg = SigningKey::new("no-alg").jwk();
    no_alg.as_object_mut().unwrap().remove("alg");
    let mut no_kid = SigningKey::new("x").jwk();
    no_kid.as_object_mut().unwrap().remove("kid");

    let set = KeySet::parse(&document(json!([
        good.jwk(),
        { "kty": "RSA", "kid": "rsa", "n": "AQAB", "e": "AQAB" },
        { "kty": "OKP", "crv": "Ed25519", "kid": "ed", "x": "AAAA" },
        { "kty": "oct", "kid": "hmac", "k": "c2VjcmV0" },
        wrong_curve,
        wrong_alg,
        encryption,
        off_curve,
        short,
        no_alg,
        no_kid,
    ])))
    .unwrap();

    assert!(set.get("good").is_some());
    // A JWK without `alg` still names an EC P-256 key, usable for ES256 only.
    assert!(set.get("no-alg").is_some());
    for kid in ["rsa", "ed", "hmac", "p384", "rs", "enc", "off", "short"] {
        assert!(set.get(kid).is_none(), "{kid}");
    }
}

#[test]
fn ambiguous_empty_or_oversized_documents_are_refused_whole() {
    let key = SigningKey::new("same");
    let other = SigningKey::new("same");
    let mut rsa_twin = json!({ "kty": "RSA", "kid": "same", "n": "AQAB", "e": "AQAB" });

    assert!(matches!(
        KeySet::parse(&document(json!([key.jwk(), other.jwk()]))),
        Err(JwksError::DuplicateKid)
    ));
    assert!(matches!(
        KeySet::parse(&document(json!([key.jwk(), rsa_twin.take()]))),
        Err(JwksError::DuplicateKid)
    ));
    assert!(matches!(
        KeySet::parse(&document(json!([]))),
        Err(JwksError::NoSigningKey)
    ));
    assert!(matches!(
        KeySet::parse(&document(json!([{ "kty": "RSA", "kid": "r" }]))),
        Err(JwksError::NoSigningKey)
    ));
    for malformed in [&b"not json"[..], b"{}", b"[]", b"{\"keys\":{}}"] {
        assert!(matches!(
            KeySet::parse(malformed),
            Err(JwksError::Malformed)
        ));
    }
    let many: Vec<_> = (0..33)
        .map(|index| SigningKey::new(&format!("k{index}")).jwk())
        .collect();
    assert!(matches!(
        KeySet::parse(&document(json!(many))),
        Err(JwksError::TooLarge)
    ));
    assert!(matches!(
        KeySet::parse(&vec![b' '; MAX_DOCUMENT_BYTES + 1]),
        Err(JwksError::TooLarge)
    ));
}

#[tokio::test(start_paused = true)]
async fn before_any_fetch_every_token_fails_closed() {
    let source = ScriptedJwks::failing();
    let cache = Jwks::new(Arc::new(source.clone()));

    assert!(!cache.is_loaded());
    assert!(matches!(
        cache.keys_for("any").await.lookup("any"),
        KeyLookup::Unavailable
    ));
    assert_eq!(source.fetches(), 1, "the first request tries to fetch");

    // Throttled: still unavailable, and no new fetch.
    assert!(matches!(
        cache.keys_for("any").await.lookup("any"),
        KeyLookup::Unavailable
    ));
    assert_eq!(source.fetches(), 1);
}

#[tokio::test(start_paused = true)]
async fn the_last_good_set_survives_an_outage() {
    let key = SigningKey::new("current");
    let source = ScriptedJwks::serving(jwks(&[&key]));
    let cache = Jwks::new(Arc::new(source.clone()));
    cache.refresh().await.unwrap();

    source.fail();
    assert!(cache.refresh().await.is_err());
    assert!(found(&cache.keys_for("current").await, "current"));

    source.serve(b"{\"keys\":[]}".to_vec());
    assert!(matches!(
        cache.refresh().await,
        Err(JwksError::NoSigningKey)
    ));
    assert!(found(&cache.keys_for("current").await, "current"));
}

#[tokio::test(start_paused = true)]
async fn a_rotated_key_is_fetched_on_its_first_token() {
    let old = SigningKey::new("old");
    let new = SigningKey::new("new");
    let source = ScriptedJwks::serving(jwks(&[&old]));
    let cache = Jwks::new(Arc::new(source.clone()));
    cache.refresh().await.unwrap();

    // The issuer rotates: the new key signs, the old one stays in its grace.
    source.serve(jwks(&[&new, &old]));
    let keys = cache.keys_for("new").await;
    assert!(found(&keys, "new"));
    assert!(
        found(&keys, "old"),
        "a retired key verifies through its grace"
    );
    assert_eq!(source.fetches(), 2);

    // Known keys never fetch.
    cache.keys_for("old").await;
    cache.keys_for("new").await;
    assert_eq!(source.fetches(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_key_the_issuer_removes_stops_verifying_at_the_next_refresh() {
    let old = SigningKey::new("old");
    let new = SigningKey::new("new");
    let source = ScriptedJwks::serving(jwks(&[&new, &old]));
    let cache = Jwks::new(Arc::new(source.clone()));
    cache.refresh().await.unwrap();

    source.serve(jwks(&[&new]));
    cache.refresh().await.unwrap();

    assert!(matches!(
        cache.keys_for("old").await.lookup("old"),
        KeyLookup::Unknown
    ));
    assert!(found(&cache.keys_for("new").await, "new"));
}

#[tokio::test(start_paused = true)]
async fn unknown_kids_refetch_at_most_every_thirty_seconds() {
    let key = SigningKey::new("current");
    let source = ScriptedJwks::serving(jwks(&[&key]));
    let cache = Jwks::new(Arc::new(source.clone()));
    cache.refresh().await.unwrap();

    for _ in 0..50 {
        assert!(matches!(
            cache.keys_for("made-up").await.lookup("made-up"),
            KeyLookup::Unknown
        ));
    }
    assert_eq!(source.fetches(), 2, "one refetch for fifty unknown kids");

    tokio::time::advance(UNKNOWN_KID_REFETCH_INTERVAL - Duration::from_millis(1)).await;
    cache.keys_for("made-up").await;
    assert_eq!(source.fetches(), 2);

    tokio::time::advance(Duration::from_millis(1)).await;
    cache.keys_for("made-up").await;
    assert_eq!(source.fetches(), 3);
}

#[tokio::test(start_paused = true)]
async fn concurrent_requests_for_a_new_key_share_one_refetch() {
    let old = SigningKey::new("old");
    let new = SigningKey::new("new");
    let source = ScriptedJwks::serving(jwks(&[&old]));
    let cache = Jwks::new(Arc::new(source.clone()));
    cache.refresh().await.unwrap();
    source.serve(jwks(&[&new, &old]));

    let lookups = (0..20).map(|_| {
        let cache = cache.clone();
        tokio::spawn(async move { found(&cache.keys_for("new").await, "new") })
    });
    for lookup in lookups {
        assert!(lookup.await.unwrap());
    }
    assert_eq!(source.fetches(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_failed_refetch_makes_an_unknown_kid_unavailable_not_invalid() {
    let key = SigningKey::new("current");
    let source = ScriptedJwks::serving(jwks(&[&key]));
    let cache = Jwks::new(Arc::new(source.clone()));
    cache.refresh().await.unwrap();
    source.fail();

    let keys = cache.keys_for("rotated").await;
    // It may be a real new key: a retryable 503, not a 401.
    assert!(matches!(keys.lookup("rotated"), KeyLookup::Unavailable));
    // The keys already known keep verifying.
    assert!(found(&keys, "current"));
}

#[tokio::test(start_paused = true)]
async fn the_background_task_refreshes_every_ten_minutes_and_retries_every_thirty_seconds() {
    let key = SigningKey::new("current");
    let source = ScriptedJwks::failing();
    let cache = Jwks::new(Arc::new(source.clone()));
    let task = tokio::spawn(cache.clone().run());
    let settle = || tokio::time::sleep(Duration::from_millis(1));

    settle().await;
    assert_eq!(source.fetches(), 1, "fetched at start");
    assert!(!cache.is_loaded());

    tokio::time::sleep(RETRY_INTERVAL).await;
    assert_eq!(source.fetches(), 2, "retried after 30 s");

    source.serve(jwks(&[&key]));
    tokio::time::sleep(RETRY_INTERVAL).await;
    assert_eq!(source.fetches(), 3);
    assert!(cache.is_loaded());

    tokio::time::sleep(REFRESH_INTERVAL - Duration::from_secs(1)).await;
    assert_eq!(source.fetches(), 3, "no fetch before ten minutes");
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(source.fetches(), 4, "refreshed after ten minutes");

    task.abort();
}

#[tokio::test]
async fn the_http_source_reads_a_jwks_and_refuses_errors_and_redirects() {
    use axum::{routing::get, Router};

    let key = SigningKey::new("current");
    let body = jwks(&[&key]);
    let large = vec![b' '; MAX_DOCUMENT_BYTES + 1];
    let app = Router::new()
        .route("/jwks", get(move || async move { body.clone() }))
        .route(
            "/down",
            get(|| async { axum::http::StatusCode::SERVICE_UNAVAILABLE }),
        )
        .route(
            "/moved",
            get(|| async { axum::response::Redirect::temporary("/jwks") }),
        )
        .route("/large", get(move || async move { large.clone() }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let source = |path: &str| HttpJwksSource::new(format!("http://{address}{path}")).unwrap();

    let document = source("/jwks").fetch().await.unwrap();
    assert!(KeySet::parse(&document).unwrap().get("current").is_some());
    assert_eq!(source("/down").fetch().await, Err(JwksError::Status));
    assert_eq!(source("/moved").fetch().await, Err(JwksError::Status));
    assert_eq!(source("/large").fetch().await, Err(JwksError::TooLarge));
    assert_eq!(
        HttpJwksSource::new("http://127.0.0.1:1/jwks".to_owned())
            .unwrap()
            .fetch()
            .await,
        Err(JwksError::Unreachable)
    );
}
