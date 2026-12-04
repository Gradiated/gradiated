//! `grada_` access tokens (docs/AUTH_TOKENS.md §3, §4): the product API's ES256 JWTs.
//!
//! The gateway only verifies: the product API is the one issuer and signer. This
//! module checks a token in the order §4 gives and returns its claims; which
//! callers and scopes a route accepts is the coordinator's decision.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::Deserialize;
use thiserror::Error;
use uuid::Uuid;

use crate::jwks::KeyLookup;

pub const ACCESS_TOKEN_PREFIX: &str = "grada_";
pub const REFRESH_TOKEN_PREFIX: &str = "gradr_";

/// `exp - iat` may not exceed ten minutes (§4), whatever is left of it now.
pub const MAX_LIFETIME_SECONDS: i64 = 600;
/// Allowed clock difference between the issuer and this gateway.
pub const CLOCK_SKEW_SECONDS: i64 = 60;

const ALGORITHM: &str = "ES256";
const TOKEN_TYPE: &str = "at+jwt";
const MAX_KID_BYTES: usize = 256;
const MAX_CLIENT_ID_BYTES: usize = 256;
const SERVICE_PREFIX: &str = "service:";

/// Exactly the issuer and this verifier's own audience (one resource URI).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Expected {
    pub issuer: String,
    pub audience: String,
}

/// Who a verified token speaks for.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Subject {
    /// A user, by their UUID (`sub` is a bare UUID).
    User(Uuid),
    /// A service client, `service:<name>` (client credentials).
    Service(String),
}

/// The claims of a verified access token.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AccessTokenClaims {
    pub subject: Subject,
    pub client_id: String,
    /// Required on user tokens; service tokens name the workspace per request.
    pub organization_id: Option<Uuid>,
    pub workspace_id: Option<Uuid>,
    pub scopes: Vec<String>,
    /// `act.sub` on a delegated token (RFC 8693).
    pub actor: Option<String>,
    pub issued_at: i64,
    pub expires_at: i64,
}

impl AccessTokenClaims {
    pub fn has_scope(&self, scope: &str) -> bool {
        self.scopes.iter().any(|granted| granted == scope)
    }
}

/// Why a token failed. Never sent: the public answer is one `invalid_token`.
#[derive(Clone, Copy, Debug, Error, Eq, PartialEq)]
pub enum TokenError {
    #[error("the token is not a compact JWS")]
    Malformed,
    #[error("the token header is not an ES256 access token header")]
    Header,
    #[error("the signing key is unknown")]
    UnknownKey,
    #[error("no signing keys were ever fetched")]
    KeysUnavailable,
    #[error("the signature does not verify")]
    Signature,
    #[error("the claims are malformed")]
    Claims,
    #[error("the issuer does not match")]
    Issuer,
    #[error("the audience does not match")]
    Audience,
    #[error("the token has expired")]
    Expired,
    #[error("the token is not valid yet")]
    NotYetValid,
    #[error("the token lives longer than allowed")]
    Lifetime,
    #[error("the subject is malformed")]
    Subject,
}

impl TokenError {
    pub fn diagnostic_code(self) -> &'static str {
        match self {
            Self::Malformed => "token_malformed",
            Self::Header => "token_header",
            Self::UnknownKey => "token_unknown_key",
            Self::KeysUnavailable => "token_keys_unavailable",
            Self::Signature => "token_signature",
            Self::Claims => "token_claims",
            Self::Issuer => "token_issuer",
            Self::Audience => "token_audience",
            Self::Expired => "token_expired",
            Self::NotYetValid => "token_not_yet_valid",
            Self::Lifetime => "token_lifetime",
            Self::Subject => "token_subject",
        }
    }
}

#[derive(Deserialize)]
struct Header {
    alg: String,
    typ: Option<String>,
    kid: Option<String>,
    /// No extension is understood, so any critical one is refused (RFC 7515 §4.1.11).
    crit: Option<serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Audience {
    One(String),
    Many(Vec<String>),
}

#[derive(Deserialize)]
struct Actor {
    sub: String,
    act: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct Payload {
    iss: String,
    aud: Audience,
    sub: String,
    client_id: String,
    exp: i64,
    iat: i64,
    nbf: Option<i64>,
    #[serde(default)]
    scope: Option<String>,
    org: Option<String>,
    ws: Option<String>,
    act: Option<Actor>,
}

fn decode_part(part: &str) -> Result<Vec<u8>, TokenError> {
    if part.is_empty() {
        return Err(TokenError::Malformed);
    }

    URL_SAFE_NO_PAD
        .decode(part)
        .map_err(|_| TokenError::Malformed)
}

/// A canonical, lowercase hyphenated UUID, as the product API writes them.
fn uuid_claim(value: &str) -> Result<Uuid, TokenError> {
    Uuid::parse_str(value)
        .ok()
        .filter(|uuid| uuid.hyphenated().to_string() == value)
        .ok_or(TokenError::Claims)
}

fn service_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes.next().is_some_and(|first| first.is_ascii_lowercase())
        && name.len() <= 63
        && bytes.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn subject(sub: &str) -> Result<Subject, TokenError> {
    if let Some(name) = sub.strip_prefix(SERVICE_PREFIX) {
        return service_name(name)
            .then(|| Subject::Service(name.to_owned()))
            .ok_or(TokenError::Subject);
    }

    uuid_claim(sub)
        .map(Subject::User)
        .map_err(|_| TokenError::Subject)
}

/// A token whose header passed §4 step 3, not yet verified.
pub struct UnverifiedToken<'a> {
    kid: String,
    signed: &'a str,
    payload: &'a str,
    signature: &'a str,
}

/// Parses a JWS (the token without its `grada_` prefix) and checks its header:
/// `alg` exactly ES256, `typ` exactly `at+jwt`, a `kid`, and no critical extension.
pub fn parse(token: &str) -> Result<UnverifiedToken<'_>, TokenError> {
    let mut parts = token.split('.');
    let (Some(header), Some(payload), Some(signature), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(TokenError::Malformed);
    };

    let parsed: Header =
        serde_json::from_slice(&decode_part(header)?).map_err(|_| TokenError::Header)?;
    let kid = parsed
        .kid
        .filter(|kid| !kid.is_empty() && kid.len() <= MAX_KID_BYTES)
        .ok_or(TokenError::Header)?;
    if parsed.alg != ALGORITHM || parsed.typ.as_deref() != Some(TOKEN_TYPE) || parsed.crit.is_some()
    {
        return Err(TokenError::Header);
    }

    Ok(UnverifiedToken {
        kid,
        signed: &token[..header.len() + 1 + payload.len()],
        payload,
        signature,
    })
}

impl UnverifiedToken<'_> {
    pub fn kid(&self) -> &str {
        &self.kid
    }

    /// Verifies the signature with the key the JWKS holds for this token's `kid`,
    /// then the claims (§4 steps 4 and 5) at `now`, in Unix seconds.
    pub fn verify(
        self,
        key: KeyLookup<'_>,
        expected: &Expected,
        now: i64,
    ) -> Result<AccessTokenClaims, TokenError> {
        let key = match key {
            KeyLookup::Found(key) => key,
            KeyLookup::Unknown => return Err(TokenError::UnknownKey),
            KeyLookup::Unavailable => return Err(TokenError::KeysUnavailable),
        };
        // ES256 signatures are the fixed 64-byte r || s (RFC 7518 §3.4).
        let signature = decode_part(self.signature)?;
        if signature.len() != 64 {
            return Err(TokenError::Signature);
        }
        key.verify_sig(self.signed.as_bytes(), &signature)
            .map_err(|_| TokenError::Signature)?;

        let claims: Payload =
            serde_json::from_slice(&decode_part(self.payload)?).map_err(|_| TokenError::Claims)?;
        check_claims(claims, expected, now)
    }
}

fn check_claims(
    claims: Payload,
    expected: &Expected,
    now: i64,
) -> Result<AccessTokenClaims, TokenError> {
    if claims.iss != expected.issuer {
        return Err(TokenError::Issuer);
    }

    // One resource URI; a token for several audiences could be replayed at each.
    let audience = match claims.aud {
        Audience::One(audience) => audience,
        Audience::Many(mut audiences) if audiences.len() == 1 => audiences.remove(0),
        Audience::Many(_) => return Err(TokenError::Audience),
    };
    if audience != expected.audience {
        return Err(TokenError::Audience);
    }

    if claims.exp <= claims.iat {
        return Err(TokenError::Claims);
    }
    if claims.exp.saturating_sub(claims.iat) > MAX_LIFETIME_SECONDS {
        return Err(TokenError::Lifetime);
    }
    if now > claims.exp.saturating_add(CLOCK_SKEW_SECONDS) {
        return Err(TokenError::Expired);
    }
    if claims.iat > now.saturating_add(CLOCK_SKEW_SECONDS)
        || claims
            .nbf
            .is_some_and(|nbf| nbf > now.saturating_add(CLOCK_SKEW_SECONDS))
    {
        return Err(TokenError::NotYetValid);
    }

    let subject = subject(&claims.sub)?;
    if claims.client_id.is_empty()
        || claims.client_id.len() > MAX_CLIENT_ID_BYTES
        || !claims.client_id.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err(TokenError::Claims);
    }

    let organization_id = claims.org.as_deref().map(uuid_claim).transpose()?;
    let workspace_id = claims.ws.as_deref().map(uuid_claim).transpose()?;
    // A user acts in one workspace of one organization (§4).
    if matches!(subject, Subject::User(_)) && (organization_id.is_none() || workspace_id.is_none())
    {
        return Err(TokenError::Claims);
    }

    let actor = match claims.act {
        None => None,
        // Nested delegation is refused (§4).
        Some(Actor { act: Some(_), .. }) => return Err(TokenError::Claims),
        Some(Actor { sub, act: None }) if !sub.is_empty() => Some(sub),
        Some(_) => return Err(TokenError::Claims),
    };

    Ok(AccessTokenClaims {
        subject,
        client_id: claims.client_id,
        organization_id,
        workspace_id,
        scopes: claims
            .scope
            .as_deref()
            .unwrap_or_default()
            .split(' ')
            .filter(|scope| !scope.is_empty())
            .map(str::to_owned)
            .collect(),
        actor,
        issued_at: claims.iat,
        expires_at: claims.exp,
    })
}

#[cfg(test)]
#[path = "access_token_tests.rs"]
mod tests;
