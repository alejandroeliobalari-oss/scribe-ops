fn main() {
    // Rebuild when the deployed URLs change.
    println!("cargo:rerun-if-env-changed=SCRIBE_APP_URL");
    println!("cargo:rerun-if-env-changed=SCRIBE_API_URL");
    tauri_build::build()
}
