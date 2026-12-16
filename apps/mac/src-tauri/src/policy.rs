//! What the Mac app does with each URL. Kept free of Tauri types so it can be unit tested.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};
use url::Url;

/// What to do when the web view wants to go somewhere.
#[derive(Debug, PartialEq, Eq)]
pub enum Navigation {
    /// Load it in the app window (the web app, or the API's sign-in exchange).
    Allow,
    /// Google sign-in: Google refuses embedded web views, so run it in the system browser.
    SignIn,
    /// Anything else (WhatsApp, Gmail, maps...): open in the default browser or app.
    OpenExternally,
}

pub struct Origins {
    pub app: Url,
    pub api: Url,
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme() && a.host_str() == b.host_str() && a.port_or_known_default() == b.port_or_known_default()
}

pub fn navigation(origins: &Origins, url: &Url) -> Navigation {
    match url.scheme() {
        "about" | "data" | "blob" => return Navigation::Allow,
        "http" | "https" => {}
        _ => return Navigation::OpenExternally,
    }
    if url.host_str() == Some("accounts.google.com") {
        return Navigation::SignIn;
    }
    if same_origin(url, &origins.api) {
        return if url.path() == "/auth/google/login" { Navigation::SignIn } else { Navigation::Allow };
    }
    if same_origin(url, &origins.app) {
        return Navigation::Allow;
    }
    Navigation::OpenExternally
}

/// PKCE pair: the verifier stays in the app, the challenge goes to the browser.
pub fn pkce_pair(random: [u8; 32]) -> (String, String) {
    let verifier = URL_SAFE_NO_PAD.encode(random);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

pub fn sign_in_start_url(api: &Url, challenge: &str) -> Url {
    let mut url = api.join("/auth/native/start").expect("valid API url");
    url.query_pairs_mut().append_pair("challenge", challenge);
    url
}

/// Result of the scribeops://auth/callback link the API sends after Google sign-in.
#[derive(Debug, PartialEq, Eq)]
pub enum Callback {
    Code(String),
    Error(String),
}

pub fn parse_callback(url: &Url) -> Option<Callback> {
    if url.scheme() != "scribeops" || url.host_str() != Some("auth") {
        return None;
    }
    let get = |k: &str| url.query_pairs().find(|(key, _)| key == k).map(|(_, v)| v.into_owned());
    if let Some(e) = get("error") {
        return Some(Callback::Error(e));
    }
    Some(get("code").map(Callback::Code).unwrap_or_else(|| Callback::Error("state".into())))
}

/// Opened in the app window: the API sets the session cookie there and redirects to the web app.
pub fn exchange_url(api: &Url, code: &str, verifier: &str) -> Url {
    let mut url = api.join("/auth/native/exchange").expect("valid API url");
    url.query_pairs_mut().append_pair("code", code).append_pair("verifier", verifier);
    url
}

pub fn login_error_url(app: &Url, reason: &str) -> Url {
    let mut url = app.join("/login").expect("valid app url");
    url.query_pairs_mut().append_pair("error", reason);
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    fn origins() -> Origins {
        Origins { app: Url::parse("https://app.example.com").unwrap(), api: Url::parse("https://api.example.com").unwrap() }
    }
    fn nav(u: &str) -> Navigation {
        navigation(&origins(), &Url::parse(u).unwrap())
    }

    #[test]
    fn keeps_the_app_and_api_inside() {
        assert_eq!(nav("https://app.example.com/open-shifts"), Navigation::Allow);
        assert_eq!(nav("https://api.example.com/auth/native/exchange?code=a"), Navigation::Allow);
        assert_eq!(nav("about:blank"), Navigation::Allow);
    }

    #[test]
    fn sends_google_sign_in_to_the_system_browser() {
        assert_eq!(nav("https://api.example.com/auth/google/login"), Navigation::SignIn);
        assert_eq!(nav("https://accounts.google.com/o/oauth2/v2/auth?x=1"), Navigation::SignIn);
    }

    #[test]
    fn opens_whatsapp_and_other_sites_outside() {
        assert_eq!(nav("https://wa.me/?text=Open%20shifts"), Navigation::OpenExternally);
        assert_eq!(nav("mailto:someone@example.com"), Navigation::OpenExternally);
        assert_eq!(nav("http://app.example.com/"), Navigation::OpenExternally, "different scheme is a different origin");
    }

    #[test]
    fn pkce_matches_the_api() {
        // RFC 7636 appendix B test vector.
        let random = [
            116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5,
            88, 83, 132, 141, 121,
        ];
        let (verifier, challenge) = pkce_pair(random);
        assert_eq!(verifier, "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
        assert_eq!(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_eq!(
            sign_in_start_url(&origins().api, &challenge).as_str(),
            "https://api.example.com/auth/native/start?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn reads_the_callback_link() {
        let p = |u: &str| parse_callback(&Url::parse(u).unwrap());
        assert_eq!(p("scribeops://auth/callback?code=abc"), Some(Callback::Code("abc".into())));
        assert_eq!(p("scribeops://auth/callback?error=not_invited"), Some(Callback::Error("not_invited".into())));
        assert_eq!(p("scribeops://auth/callback"), Some(Callback::Error("state".into())));
        assert_eq!(p("https://example.com/?code=abc"), None);
        assert_eq!(
            exchange_url(&origins().api, "abc", "v").as_str(),
            "https://api.example.com/auth/native/exchange?code=abc&verifier=v"
        );
    }
}
