//! Owned by workstream: Android and Mac wrappers + widget.
//!
//! Scribe Ops for Mac: one window showing the deployed web app (docs/adr/0001).
//! - Google sign-in runs in the system browser and comes back through the
//!   scribeops:// link (server side: apps/api/src/auth/native.ts).
//! - Links that leave the app (WhatsApp Announcements, mail) open in the default browser/app.
//!
//! Build-time settings: SCRIBE_APP_URL and SCRIBE_API_URL (defaults: local `pnpm dev`).

mod policy;

use std::sync::Mutex;

use policy::{Callback, Navigation, Origins};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri::webview::NewWindowResponse;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;
use url::Url;

const APP_URL: &str = match option_env!("SCRIBE_APP_URL") {
    Some(u) => u,
    None => "http://localhost:5173",
};
const API_URL: &str = match option_env!("SCRIBE_API_URL") {
    Some(u) => u,
    None => "http://localhost:8787",
};
const MAIN: &str = "main";

/// PKCE verifier of the sign-in in progress.
#[derive(Default)]
struct PendingSignIn(Mutex<Option<String>>);

fn origins() -> Origins {
    Origins {
        app: Url::parse(APP_URL).expect("SCRIBE_APP_URL must be a URL"),
        api: Url::parse(API_URL).expect("SCRIBE_API_URL must be a URL"),
    }
}

fn start_sign_in(app: &AppHandle) {
    let mut random = [0u8; 32];
    if getrandom::fill(&mut random).is_err() {
        return;
    }
    let (verifier, challenge) = policy::pkce_pair(random);
    *app.state::<PendingSignIn>().0.lock().unwrap() = Some(verifier);
    let url = policy::sign_in_start_url(&origins().api, &challenge);
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
}

fn handle_link(app: &AppHandle, url: &Url) {
    let Some(callback) = policy::parse_callback(url) else { return };
    let Some(window) = app.get_webview_window(MAIN) else { return };
    let verifier = app.state::<PendingSignIn>().0.lock().unwrap().take();
    let target = match (callback, verifier) {
        (Callback::Code(code), Some(verifier)) => policy::exchange_url(&origins().api, &code, &verifier),
        (Callback::Code(_), None) => policy::login_error_url(&origins().app, "state"),
        (Callback::Error(reason), _) => policy::login_error_url(&origins().app, &reason),
    };
    let _ = window.navigate(target);
    let _ = window.unminimize();
    let _ = window.set_focus();
}

/// Decides a navigation; returns whether the web view may load it.
fn route(app: &AppHandle, url: &Url) -> bool {
    match policy::navigation(&origins(), url) {
        Navigation::Allow => true,
        Navigation::SignIn => {
            start_sign_in(app);
            false
        }
        Navigation::OpenExternally => {
            let _ = app.opener().open_url(url.as_str(), None::<&str>);
            false
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(PendingSignIn::default())
        .setup(|app| {
            let nav_handle = app.handle().clone();
            let popup_handle = app.handle().clone();
            WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(origins().app))
                .title("Scribe Ops")
                .inner_size(1280.0, 820.0)
                .min_inner_size(900.0, 600.0)
                .on_navigation(move |url| route(&nav_handle, url))
                // window.open (e.g. the WhatsApp Announcement) never makes a second window.
                .on_new_window(move |url, _features| {
                    if route(&popup_handle, &url) {
                        if let Some(w) = popup_handle.get_webview_window(MAIN) {
                            let _ = w.navigate(url);
                        }
                    }
                    NewWindowResponse::Deny
                })
                .build()?;

            let link_handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_link(&link_handle, &url);
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    handle_link(app.handle(), &url);
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Scribe Ops");
}
