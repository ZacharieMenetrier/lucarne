// The icon and description of player.rc, in the exe (scripts/windows.mjs writes the icon first).
fn main() {
  println!("cargo:rerun-if-changed=player.rc");
  println!("cargo:rerun-if-changed=target/player.ico");
  embed_resource::compile("player.rc", embed_resource::NONE).manifest_optional().unwrap();
}
