fn main() {
    tauri_build::build();
    println!("cargo:rerun-if-changed=bridge/bridge.js");
}
