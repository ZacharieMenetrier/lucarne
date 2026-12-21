// The Windows player: a window holding a WebView2 (the Edge that comes with Windows 10 and 11),
// playing the game's web build. server/windows.mjs makes each game's exe from this one, with
// the web build's files after the end of the program (Windows runs a program and ignores what
// follows it):
//
//   the files, one after the other
//   the list   lines of text: the game's name, its id, the width and height of its screen
//              in game pixels, then each file as "path<TAB>start<TAB>length"
//   24 bytes   where the files start, how long the list is (two u64, little-endian), and
//              "LUCARNE1"
//
// The page is served from memory at lucarne://game/ (wry gives it the origin
// https://lucarne.game): a real https origin, so saves and online play work as in a browser. Its
// browser data (the saves) is kept per game in %LOCALAPPDATA%\<id>. Nothing of Windows is given
// to the page: no bridge but the one that asks for full screen.

#![windows_subsystem = "windows"]

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use tao::dpi::{PhysicalPosition, PhysicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows};
use tao::window::{Fullscreen, Icon, WindowBuilder};
use wry::http::{header, Request, Response, StatusCode};
use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows};

const MAGIC: &[u8; 8] = b"LUCARNE1";
/// The icon in player.rc: server/windows.mjs draws the game's into it.
const ICON: u16 = 1;
/// The most of the screen the window takes at first: the rest shows it is a window.
const ROOM: f64 = 0.85;

struct Game {
  name: String,
  id: String,
  width: u32,
  height: u32,
  bytes: Vec<u8>,
  files: HashMap<String, (usize, usize)>,
}

enum Ask {
  Fullscreen(bool),
  ToggleFullscreen,
}

fn main() {
  if let Err(err) = play() {
    say(&err);
  }
}

fn play() -> Result<(), String> {
  let game = Arc::new(read_game()?);
  let event_loop = EventLoopBuilder::<Ask>::with_user_event().build();
  let proxy = event_loop.create_proxy();

  let icon = Icon::from_resource(ICON, None).ok();
  let window = WindowBuilder::new()
    .with_title(&game.name)
    .with_window_icon(icon.clone())
    .with_taskbar_icon(icon)
    .with_visible(false)
    .build(&event_loop)
    .map_err(|err| format!("The game's window could not be made: {err}"))?;

  // The window: the game at the largest whole number of pixels per game pixel that leaves room
  // around it, in the middle of its screen.
  if let Some(monitor) = window.current_monitor().or_else(|| window.primary_monitor()) {
    let area = monitor.size();
    let scale = ((area.width as f64 * ROOM / game.width as f64).min(area.height as f64 * ROOM / game.height as f64)).floor().max(1.0) as u32;
    let size = PhysicalSize::new(game.width * scale, game.height * scale);
    window.set_inner_size(size);
    let outer = window.outer_size();
    let at = monitor.position();
    window.set_outer_position(PhysicalPosition::new(
      at.x + (area.width as i32 - outer.width as i32) / 2,
      at.y + (area.height as i32 - outer.height as i32) / 2,
    ));
  }

  let data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join(&game.id);
  let mut context = WebContext::new(Some(data));
  let served = game.clone();
  let asked = proxy;
  let _webview = WebViewBuilder::new_with_web_context(&mut context)
    .with_url("lucarne://game/index.html")
    .with_https_scheme(true)
    .with_custom_protocol("lucarne".into(), move |_, request| serve(&served, &request))
    // Full screen: F11 or Alt+Enter as in a browser, and the game's own button.
    .with_initialization_script(
      "addEventListener('keydown', (e) => { if (e.key === 'F11' || (e.key === 'Enter' && e.altKey)) { e.preventDefault(); window.ipc.postMessage('toggle') } }, true);\
       document.addEventListener('fullscreenchange', () => window.ipc.postMessage(document.fullscreenElement ? 'enter' : 'leave'));",
    )
    .with_ipc_handler(move |request| {
      let ask = match request.body().as_str() {
        "toggle" => Ask::ToggleFullscreen,
        "enter" => Ask::Fullscreen(true),
        "leave" => Ask::Fullscreen(false),
        _ => return,
      };
      let _ = asked.send_event(ask);
    })
    .with_background_color((0, 0, 0, 255))
    .with_autoplay(true)
    .with_devtools(false)
    .with_hotkeys_zoom(false)
    .with_default_context_menus(false)
    .with_browser_accelerator_keys(false)
    .build(&window)
    .map_err(|err| {
      format!(
        "{} needs Microsoft Edge WebView2, which comes with Windows 10 and 11. Install it from https://go.microsoft.com/fwlink/p/?LinkId=2124703 and open the game again.\n\n({err})",
        game.name
      )
    })?;
  window.set_visible(true);
  window.set_focus();

  event_loop.run(move |event, _, flow| {
    *flow = ControlFlow::Wait;
    match event {
      Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *flow = ControlFlow::Exit,
      Event::UserEvent(ask) => {
        let full = match ask {
          Ask::Fullscreen(full) => full,
          Ask::ToggleFullscreen => window.fullscreen().is_none(),
        };
        if full != window.fullscreen().is_some() {
          window.set_fullscreen(full.then(|| Fullscreen::Borderless(None)));
        }
      }
      _ => {}
    }
  });
}

/// A file of the web build, or "not found".
fn serve(game: &Game, request: &Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
  let path = request.uri().path().trim_start_matches('/');
  let path = if path.is_empty() { "index.html" } else { path };
  let Some(&(start, length)) = game.files.get(path) else {
    return Response::builder().status(StatusCode::NOT_FOUND).body(Cow::Borrowed(&[][..])).unwrap();
  };
  Response::builder()
    .header(header::CONTENT_TYPE, kind(path))
    .header(header::CACHE_CONTROL, "no-store")
    .body(Cow::Owned(game.bytes[start..start + length].to_vec()))
    .unwrap()
}

/// What a file is, by its ending: what the page needs to read it.
fn kind(path: &str) -> &'static str {
  match path.rsplit('.').next().unwrap_or("") {
    "html" => "text/html; charset=utf-8",
    "js" | "mjs" => "text/javascript; charset=utf-8",
    "css" => "text/css; charset=utf-8",
    "json" => "application/json",
    "png" => "image/png",
    "svg" => "image/svg+xml",
    "wasm" => "application/wasm",
    "wav" => "audio/wav",
    "ogg" => "audio/ogg",
    "mp3" => "audio/mpeg",
    "woff2" => "font/woff2",
    "glsl" | "txt" | "ts" => "text/plain; charset=utf-8",
    _ => "application/octet-stream",
  }
}

/// The game this exe holds, after its end.
fn read_game() -> Result<Game, String> {
  let exe = std::env::current_exe().map_err(|err| format!("The game could not find itself: {err}"))?;
  let bytes = std::fs::read(&exe).map_err(|err| format!("The game could not read itself: {err}"))?;
  let alone = "This is Lucarne's Windows player alone: each game's build holds a copy of it with the game.";
  if bytes.len() < 24 || &bytes[bytes.len() - 8..] != MAGIC {
    return Err(alone.into());
  }
  let number = |at: usize| u64::from_le_bytes(bytes[at..at + 8].try_into().unwrap()) as usize;
  let start = number(bytes.len() - 24);
  let listed = number(bytes.len() - 16);
  let end = bytes.len() - 24;
  if start > end || listed > end - start {
    return Err(alone.into());
  }
  let list = std::str::from_utf8(&bytes[end - listed..end]).map_err(|_| alone.to_string())?;
  let mut lines = list.lines();
  let mut next = || lines.next().ok_or_else(|| alone.to_string());
  let name = next()?.to_string();
  let id = next()?.to_string();
  let width = next()?.parse().map_err(|_| alone.to_string())?;
  let height = next()?.parse().map_err(|_| alone.to_string())?;
  let mut files = HashMap::new();
  for line in lines {
    let mut parts = line.split('\t');
    let (Some(path), Some(from), Some(length)) = (parts.next(), parts.next(), parts.next()) else { return Err(alone.into()) };
    let from: usize = from.parse().map_err(|_| alone.to_string())?;
    let length: usize = length.parse().map_err(|_| alone.to_string())?;
    if from > end - listed - start || length > end - listed - start - from {
      return Err(alone.into());
    }
    files.insert(path.to_string(), (start + from, length));
  }
  Ok(Game { name, id, width, height, bytes, files })
}

/// Says what went wrong in a box: a program without a console has nowhere else to.
fn say(text: &str) {
  use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
  let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
  let text = wide(text);
  let title = wide("Lucarne");
  unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR) };
}
