//! The §4 validation matrix for `grada_` access tokens, with real ES256 keys.

use aws_lc_rs::{
    rand::SystemRandom,
    rsa::{KeyPair as RsaKeyPair, KeySize},
    signature::{Ed25519KeyPair, KeyPair as _, RSA_PKCS1_SHA256},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde_json::{json, Value};
use uuid::Uuid;

use super::*;
use crate::{jwks::KeySet, token_test_support::*};

const ORGANIZATION: Uuid = Uuid::from_u128(0x0198ae5a25297c1a801bdc9d5f876a93);
const WORKSPACE: Uuid = Uuid::from_u128(0x0198ae5a25297c1a801bdc9d5f876a94);

fn verify_against(set: &KeySet, token: &str, now: i64) -> Result<AccessTokenClaims, TokenError> {
    let token = parse(token)?;
    let key = match set.get(token.kid()) {
        Some(key) => KeyLookup::Found(key),
        None => KeyLookup::Unknown,
    };
    token.verify(key, &expected(), now)
}

struct Issuer {
    key: SigningKey,
    set: KeySet,
}

impl Issuer {
    fn new() -> Self {
        let key = SigningKey::new("key-2026-12");
        let set = KeySet::parse(&jwks(&[&key])).unwrap();
        Self { key, set }
    }

    fn check(&self, claims: &Value) -> Result<AccessTokenClaims, TokenError> {
        verify_against(&self.set, &self.key.sign(claims), NOW)
    }

    fn check_signed(&self, token: &str) -> Result<AccessTokenClaims, TokenError> {
        verify_against(&self.set, token, NOW)
    }
}

fn user() -> Value {
    user_claims(NOW - 60, ORGANIZATION, WORKSPACE)
}

fn with(mut claims: Value, name: &str, value: Value) -> Value {
    claims[name] = value;
    claims
}

fn without(mut claims: Value, name: &str) -> Value {
    claims.as_object_mut().unwrap().remove(name);
    claims
}

#[test]
fn a_user_token_yields_its_user_workspace_scopes_and_client() {
    let claims = Issuer::new().check(&user()).unwrap();

    assert_eq!(
        claims,
        AccessTokenClaims {
            subject: Subject::User(USER_ID),
            client_id: "grad-cli".to_owned(),
            organization_id: Some(ORGANIZATION),
            workspace_id: Some(WORKSPACE),
            scopes: vec!["inference".to_owned(), "offline_access".to_owned()],
            actor: None,
            issued_at: NOW - 60,
            expires_at: NOW + 540,
        }
    );
    assert!(claims.has_scope("inference"));
    assert!(!claims.has_scope("inference:eval"));
}

#[test]
fn a_service_token_needs_no_workspace() {
    let claims = Issuer::new()
        .check(&service_claims(NOW, "grad", "inference:eval"))
        .unwrap();

    assert_eq!(claims.subject, Subject::Service("grad".to_owned()));
    assert_eq!(claims.client_id, "service:grad");
    assert_eq!((claims.organization_id, claims.workspace_id), (None, None));
    assert_eq!(claims.scopes, ["inference:eval"]);
}

#[test]
fn expiry_allows_sixty_seconds_of_skew_and_no_more() {
    let issuer = Issuer::new();
    let issued = |iat: i64| user_claims(iat, ORGANIZATION, WORKSPACE);

    // exp = NOW - 60: still inside the skew.
    assert!(issuer.check(&issued(NOW - 660)).is_ok());
    assert_eq!(issuer.check(&issued(NOW - 661)), Err(TokenError::Expired));
    assert_eq!(
        issuer.check(&issued(NOW - 100_000)),
        Err(TokenError::Expired)
    );
}

#[test]
fn a_token_from_the_future_is_refused_beyond_the_skew() {
    let issuer = Issuer::new();

    assert!(issuer
        .check(&user_claims(NOW + 60, ORGANIZATION, WORKSPACE))
        .is_ok());
    assert_eq!(
        issuer.check(&user_claims(NOW + 61, ORGANIZATION, WORKSPACE)),
        Err(TokenError::NotYetValid)
    );
    assert_eq!(
        issuer.check(&with(user(), "nbf", json!(NOW + 61))),
        Err(TokenError::NotYetValid)
    );
    assert!(issuer.check(&with(user(), "nbf", json!(NOW))).is_ok());
}

#[test]
fn lifetime_is_exp_minus_iat_never_exp_minus_now() {
    let issuer = Issuer::new();

    let at_limit = with(user(), "exp", json!(NOW - 60 + 600));
    assert!(issuer.check(&at_limit).is_ok());

    // 601 s, checked a second before it expires: exp - now is tiny, but the
    // token was minted to live too long (the PR #202 finding).
    let iat = NOW - 600;
    let long = json!({
        "iat": iat,
        "exp": iat + 601,
    });
    let mut claims = user();
    claims["iat"] = long["iat"].clone();
    claims["exp"] = long["exp"].clone();
    assert_eq!(issuer.check(&claims), Err(TokenError::Lifetime));

    let day = with(user(), "exp", json!(NOW + 86_400));
    assert_eq!(issuer.check(&day), Err(TokenError::Lifetime));

    for exp in [NOW - 60, NOW - 61] {
        assert_eq!(
            issuer.check(&with(user(), "exp", json!(exp))),
            Err(TokenError::Claims),
            "exp {exp} not after iat"
        );
    }
}

#[test]
fn issuer_and_audience_must_match_exactly() {
    let issuer = Issuer::new();

    for iss in [
        "https://api.gradiated.com/",
        "http://api.gradiated.com",
        "https://API.gradiated.com",
        "https://evil.example",
        "",
    ] {
        assert_eq!(
            issuer.check(&with(user(), "iss", json!(iss))),
            Err(TokenError::Issuer),
            "{iss}"
        );
    }

    for aud in [
        json!(TRAINING),
        json!("https://mcp.gradiated.com/mcp"),
        json!("https://api.gradiated.com/internal"),
        json!("https://api.gradiated.com/inference/"),
        json!("inference"),
        json!([INFERENCE, TRAINING]),
        json!([TRAINING, INFERENCE]),
        json!([]),
    ] {
        assert_eq!(
            issuer.check(&with(user(), "aud", aud.clone())),
            Err(TokenError::Audience),
            "{aud}"
        );
    }

    assert!(issuer
        .check(&with(user(), "aud", json!([INFERENCE])))
        .is_ok());
}

#[test]
fn a_tampered_payload_or_header_fails_the_signature() {
    let issuer = Issuer::new();
    let token = issuer.key.sign(&user());
    let parts: Vec<&str> = token.split('.').collect();

    let other_workspace = with(user(), "ws", json!(Uuid::from_u128(7).to_string()));
    let payload = encode(&other_workspace);
    assert_eq!(
        issuer.check_signed(&format!("{}.{payload}.{}", parts[0], parts[2])),
        Err(TokenError::Signature)
    );

    // The same header, re-encoded with another member order, is other bytes.
    let header = encode(&json!({ "typ": "at+jwt", "kid": issuer.key.kid, "alg": "ES256" }));
    assert_eq!(
        issuer.check_signed(&format!("{header}.{}.{}", parts[1], parts[2])),
        Err(TokenError::Signature)
    );

    let mut signature = URL_SAFE_NO_PAD.decode(parts[2]).unwrap();
    signature[10] ^= 1;
    let flipped = URL_SAFE_NO_PAD.encode(signature);
    assert_eq!(
        issuer.check_signed(&format!("{}.{}.{flipped}", parts[0], parts[1])),
        Err(TokenError::Signature)
    );
}

#[test]
fn another_key_under_a_published_kid_fails_the_signature() {
    let issuer = Issuer::new();
    let impostor = SigningKey::new(&issuer.key.kid);

    assert_eq!(
        issuer.check_signed(&impostor.sign(&user())),
        Err(TokenError::Signature)
    );
}

#[test]
fn an_unpublished_kid_is_unknown() {
    let issuer = Issuer::new();
    let other = SigningKey::new("key-elsewhere");

    assert_eq!(
        issuer.check_signed(&other.sign(&user())),
        Err(TokenError::UnknownKey)
    );
}

#[test]
fn keys_that_are_unavailable_fail_closed() {
    let issuer = Issuer::new();
    let signed = issuer.key.sign(&user());
    let token = parse(&signed).unwrap();

    assert_eq!(
        token.verify(KeyLookup::Unavailable, &expected(), NOW),
        Err(TokenError::KeysUnavailable)
    );
}

#[test]
fn only_es256_with_at_jwt_and_a_kid_is_accepted() {
    let issuer = Issuer::new();
    let kid = issuer.key.kid.clone();

    for header in [
        json!({ "alg": "ES256", "kid": kid }),
        json!({ "alg": "ES256", "typ": "JWT", "kid": kid }),
        json!({ "alg": "ES256", "typ": "application/at+jwt", "kid": kid }),
        json!({ "alg": "ES256", "typ": "AT+JWT", "kid": kid }),
        json!({ "alg": "ES256", "typ": "at+jwt" }),
        json!({ "alg": "ES256", "typ": "at+jwt", "kid": "" }),
        json!({ "alg": "ES256", "typ": "at+jwt", "kid": 7 }),
        json!({ "alg": "ES384", "typ": "at+jwt", "kid": kid }),
        json!({ "alg": "es256", "typ": "at+jwt", "kid": kid }),
        json!({ "alg": "ES256", "typ": "at+jwt", "kid": kid, "crit": ["exp"] }),
        json!({ "typ": "at+jwt", "kid": kid }),
    ] {
        assert_eq!(
            issuer.check_signed(&issuer.key.sign_with(&header, &user())),
            Err(TokenError::Header),
            "{header}"
        );
    }
}

/// Algorithm confusion: a token signed some other way under the published kid,
/// each correctly signed for its own algorithm, never reaches a verifier.
#[test]
fn algorithm_swaps_are_refused_before_any_key_is_used() {
    let issuer = Issuer::new();
    let kid = issuer.key.kid.clone();
    let payload = encode(&user());
    let signed = |alg: &str| {
        format!(
            "{}.{payload}",
            encode(&json!({ "alg": alg, "typ": "at+jwt", "kid": kid }))
        )
    };

    // none: no signature at all.
    let none = format!("{}.", signed("none"));
    assert_eq!(issuer.check_signed(&none), Err(TokenError::Header));

    // HS256 keyed with the public key's bytes, the classic confusion.
    let message = signed("HS256");
    let public = issuer.key.jwk().to_string();
    let mac = aws_lc_rs::hmac::sign(
        &aws_lc_rs::hmac::Key::new(aws_lc_rs::hmac::HMAC_SHA256, public.as_bytes()),
        message.as_bytes(),
    );
    let hs256 = format!("{message}.{}", URL_SAFE_NO_PAD.encode(mac.as_ref()));
    assert_eq!(issuer.check_signed(&hs256), Err(TokenError::Header));

    // RS256 with a real RSA key.
    let rsa = RsaKeyPair::generate(KeySize::Rsa2048).unwrap();
    let message = signed("RS256");
    let mut signature = vec![0; rsa.public_modulus_len()];
    rsa.sign(
        &RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        message.as_bytes(),
        &mut signature,
    )
    .unwrap();
    let rs256 = format!("{message}.{}", URL_SAFE_NO_PAD.encode(signature));
    assert_eq!(issuer.check_signed(&rs256), Err(TokenError::Header));

    // EdDSA with a real Ed25519 key, published under the same kid elsewhere.
    let ed = Ed25519KeyPair::generate().unwrap();
    let message = signed("EdDSA");
    let eddsa = format!(
        "{message}.{}",
        URL_SAFE_NO_PAD.encode(ed.sign(message.as_bytes()).as_ref())
    );
    assert_eq!(issuer.check_signed(&eddsa), Err(TokenError::Header));
    let okp = json!({
        "kty": "OKP", "crv": "Ed25519", "alg": "EdDSA", "kid": "ed-key",
        "x": URL_SAFE_NO_PAD.encode(ed.public_key().as_ref()),
    });
    let set =
        KeySet::parse(&serde_json::to_vec(&json!({ "keys": [issuer.key.jwk(), okp] })).unwrap())
            .unwrap();
    assert!(
        set.get("ed-key").is_none(),
        "an EdDSA key is never a signing key here"
    );
}

#[test]
fn malformed_compact_serializations_are_refused() {
    let issuer = Issuer::new();
    let token = issuer.key.sign(&user());
    let parts: Vec<&str> = token.split('.').collect();

    for (case, malformed) in [
        ("empty", String::new()),
        ("two parts", format!("{}.{}", parts[0], parts[1])),
        ("four parts", format!("{token}.{}", parts[2])),
        ("empty signature", format!("{}.{}.", parts[0], parts[1])),
        ("empty payload", format!("{}..{}", parts[0], parts[2])),
        ("padded", format!("{}.{}.{}=", parts[0], parts[1], parts[2])),
        (
            "standard base64",
            format!("{}.{}.{}+/", parts[0], parts[1], parts[2]),
        ),
        ("not base64", format!("{}.{}.!!!", parts[0], parts[1])),
    ] {
        let result = issuer.check_signed(&malformed);
        assert!(
            matches!(result, Err(TokenError::Malformed | TokenError::Signature)),
            "{case}: {result:?}"
        );
    }

    let not_json = URL_SAFE_NO_PAD.encode("not json");
    assert_eq!(
        issuer.check_signed(&format!("{not_json}.e30.c2ln")),
        Err(TokenError::Header)
    );
    assert_eq!(
        issuer.check_signed(&format!("{}.e30.c2ln", encode(&json!("string")))),
        Err(TokenError::Header)
    );
}

#[test]
fn a_der_or_short_signature_is_not_es256() {
    let issuer = Issuer::new();
    let token = issuer.key.sign(&user());
    let (signed, signature) = token.rsplit_once('.').unwrap();
    let raw = URL_SAFE_NO_PAD.decode(signature).unwrap();

    // DER: SEQUENCE { INTEGER r, INTEGER s }.
    let mut der = vec![0x30, 68, 0x02, 32];
    der.extend_from_slice(&raw[..32]);
    der.extend_from_slice(&[0x02, 32]);
    der.extend_from_slice(&raw[32..]);
    for bytes in [der, raw[..63].to_vec(), [raw.clone(), vec![0]].concat()] {
        let altered = format!("{signed}.{}", URL_SAFE_NO_PAD.encode(bytes));
        assert_eq!(issuer.check_signed(&altered), Err(TokenError::Signature));
    }
}

#[test]
fn user_tokens_need_a_canonical_organization_and_workspace() {
    let issuer = Issuer::new();
    let upper = WORKSPACE.hyphenated().to_string().to_uppercase();

    for claims in [
        without(user(), "ws"),
        without(user(), "org"),
        with(user(), "ws", json!(null)),
        with(user(), "ws", json!("")),
        with(user(), "ws", json!("not-a-uuid")),
        with(user(), "ws", json!(upper)),
        with(user(), "ws", json!(WORKSPACE.simple().to_string())),
        with(user(), "ws", json!(7)),
        with(user(), "org", json!("workspace")),
    ] {
        assert_eq!(issuer.check(&claims), Err(TokenError::Claims), "{claims}");
    }
}

#[test]
fn the_subject_is_a_bare_uuid_or_a_service_name() {
    let issuer = Issuer::new();

    for sub in [
        format!("user:{USER_ID}"),
        USER_ID.simple().to_string(),
        "service:".to_owned(),
        "service:Grad".to_owned(),
        "service:grad server".to_owned(),
        "service:-grad".to_owned(),
        format!("service:{}", "a".repeat(64)),
        "grad".to_owned(),
        String::new(),
    ] {
        assert_eq!(
            issuer.check(&with(user(), "sub", json!(sub))),
            Err(TokenError::Subject),
            "{sub}"
        );
    }

    assert_eq!(
        issuer.check(&with(user(), "sub", json!(7))),
        Err(TokenError::Claims)
    );
}

#[test]
fn required_claims_are_required_and_typed() {
    let issuer = Issuer::new();

    for name in ["iss", "aud", "sub", "client_id", "exp", "iat"] {
        assert!(issuer.check(&without(user(), name)).is_err(), "{name}");
    }
    for (name, value) in [
        ("exp", json!(NOW as f64 + 0.5)),
        ("exp", json!((NOW + 500).to_string())),
        ("iat", json!(null)),
        ("client_id", json!("")),
        ("client_id", json!("a b")),
        ("scope", json!(["inference"])),
    ] {
        assert_eq!(
            issuer.check(&with(user(), name, value.clone())),
            Err(TokenError::Claims),
            "{name}: {value}"
        );
    }

    let no_scope = issuer.check(&without(user(), "scope")).unwrap();
    assert!(no_scope.scopes.is_empty());
}

#[test]
fn delegation_is_reported_and_nested_delegation_refused() {
    let issuer = Issuer::new();

    let delegated = issuer
        .check(&with(user(), "act", json!({ "sub": "service:grad" })))
        .unwrap();
    assert_eq!(delegated.actor.as_deref(), Some("service:grad"));

    for act in [
        json!({ "sub": "service:grad", "act": { "sub": "service:other" } }),
        json!({ "sub": "" }),
        json!({}),
        json!("service:grad"),
    ] {
        assert_eq!(
            issuer.check(&with(user(), "act", act.clone())),
            Err(TokenError::Claims),
            "{act}"
        );
    }
}

#[test]
fn every_failure_has_a_bounded_diagnostic_code() {
    for error in [
        TokenError::Malformed,
        TokenError::Header,
        TokenError::UnknownKey,
        TokenError::KeysUnavailable,
        TokenError::Signature,
        TokenError::Claims,
        TokenError::Issuer,
        TokenError::Audience,
        TokenError::Expired,
        TokenError::NotYetValid,
        TokenError::Lifetime,
        TokenError::Subject,
    ] {
        assert!(error.diagnostic_code().starts_with("token_"));
    }
}
