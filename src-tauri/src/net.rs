//! YouTube without a VPN (desktop app).
//!
//! In Iran youtube.com and googlevideo.com are blocked by the network: DNS answers are poisoned and the
//! TLS ClientHello is dropped when deep packet inspection reads the site's name (SNI) in it. Both can be
//! stepped around from this device, with no server in between:
//!
//!  - the address comes from DNS over HTTPS (Cloudflare / Google, asked by IP address, so there is no
//!    name to read in that request either);
//!  - the ClientHello is sent as many small TLS records, each in its own TCP segment, so the name never
//!    sits whole in one packet. Servers put the records back together, inspection usually does not.
//!
//! This also means YouTube sees the user's own home address instead of a VPN's shared datacenter one,
//! which is what sets off its "not a bot?" check.
//!
//! WebView2 sends every https request through this proxy (`--proxy-server`, see lib.rs). Only YouTube
//! hosts get the treatment above; everything else is a plain tunnel. When the trick does not get an
//! answer (the network blocks the address itself, or inspection catches up), the connection goes
//! through Bridge's local proxy (127.0.0.1:2080) if it is running, and that host stays on Bridge for
//! ten minutes. The ClientHello is kept, so the fallback costs no extra round trip for the page.

use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::{sleep, timeout};

/// How YouTube connections go out. Chosen in Settings; read once when the app starts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
  /// DoH + split ClientHello, Bridge when that gets no answer.
  Auto,
  /// Always through Bridge's local proxy (direct when Bridge is not running).
  Bridge,
  /// No proxy at all: the system's own network (and VPN, if any).
  Off,
}

impl Default for Mode {
  fn default() -> Self {
    Mode::Auto
  }
}

/// Bridge's local SOCKS5 / HTTP proxy.
const BRIDGE: &str = "127.0.0.1:2080";

/// Hosts that get the DoH + split ClientHello treatment (and Bridge as the fallback).
const YOUTUBE: &[&str] = &[
  "youtube.com",
  "googlevideo.com",
  "ytimg.com",
  "ggpht.com",
  "youtu.be",
  "youtube-nocookie.com",
  "googleusercontent.com",
  "youtubei.googleapis.com",
  // SoundCloud is filtered the same way: site, API, artwork / scripts, audio
  "soundcloud.com",
  "sndcdn.com",
  "soundcloud.cloud",
];

/// A client for `http_get` (lib.rs): through this proxy when it runs, so SoundCloud gets the same treatment.
pub fn http_client() -> &'static reqwest::Client {
  static C: OnceLock<reqwest::Client> = OnceLock::new();
  C.get_or_init(|| {
    let port = current_status().port;
    let mut b = reqwest::Client::builder()
      .timeout(Duration::from_secs(25))
      .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
    b = match port.and_then(|p| reqwest::Proxy::https(format!("http://127.0.0.1:{p}")).ok()) {
      Some(proxy) => b.proxy(proxy),
      None => b.no_proxy(),
    };
    b.build().unwrap_or_else(|_| reqwest::Client::new())
  })
}

/// The suffix a host matched (googlevideo hosts all differ; they share one verdict), if any.
fn youtube_key(host: &str) -> Option<&'static str> {
  let h = host.trim_end_matches('.').to_ascii_lowercase();
  YOUTUBE.iter().copied().find(|s| h == *s || h.ends_with(&format!(".{s}")))
}

/* ───────────────────────── what happened (shown in Settings) ───────────────────────── */

#[derive(Clone, Debug, Default, Serialize)]
pub struct Status {
  pub mode: Option<Mode>,
  pub port: Option<u16>,
  /// Connections to YouTube that worked with no VPN, went through Bridge, or failed.
  pub direct: u32,
  pub bridge: u32,
  pub failed: u32,
  /// "direct" / "bridge" / "failed": how the latest YouTube connection went.
  pub last: Option<String>,
}

fn status() -> &'static Mutex<Status> {
  static S: OnceLock<Mutex<Status>> = OnceLock::new();
  S.get_or_init(|| Mutex::new(Status::default()))
}

fn note(route: &str) {
  if let Ok(mut s) = status().lock() {
    match route {
      "direct" => s.direct += 1,
      "bridge" => s.bridge += 1,
      _ => s.failed += 1,
    }
    s.last = Some(route.to_string());
  }
}

pub fn current_status() -> Status {
  status().lock().map(|s| s.clone()).unwrap_or_default()
}

/// Hosts (by suffix) where the split ClientHello got no answer lately: straight to Bridge for a while.
fn blocked() -> &'static Mutex<HashMap<&'static str, Instant>> {
  static B: OnceLock<Mutex<HashMap<&'static str, Instant>>> = OnceLock::new();
  B.get_or_init(|| Mutex::new(HashMap::new()))
}

const BLOCKED_FOR: Duration = Duration::from_secs(600);

fn is_blocked(key: &'static str) -> bool {
  blocked()
    .lock()
    .map(|b| b.get(key).is_some_and(|t| t.elapsed() < BLOCKED_FOR))
    .unwrap_or(false)
}

fn set_blocked(key: &'static str, on: bool) {
  if let Ok(mut b) = blocked().lock() {
    if on {
      b.insert(key, Instant::now());
    } else {
      b.remove(key);
    }
  }
}

/* ───────────────────────── DNS over HTTPS ───────────────────────── */

fn doh_client() -> &'static reqwest::Client {
  static C: OnceLock<reqwest::Client> = OnceLock::new();
  C.get_or_init(|| {
    reqwest::Client::builder()
      .no_proxy()
      .timeout(Duration::from_secs(4))
      .build()
      .unwrap_or_else(|_| reqwest::Client::new())
  })
}

fn dns_cache() -> &'static Mutex<HashMap<String, (Vec<IpAddr>, Instant)>> {
  static D: OnceLock<Mutex<HashMap<String, (Vec<IpAddr>, Instant)>>> = OnceLock::new();
  D.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Asked by IP address (no name in the request to inspect); both answer the same JSON.
const DOH: &[&str] = &["https://1.1.1.1/dns-query", "https://8.8.8.8/resolve", "https://1.0.0.1/dns-query"];

async fn doh(host: &str) -> Option<Vec<IpAddr>> {
  for base in DOH {
    let url = format!("{base}?name={host}&type=A");
    let Ok(res) = doh_client().get(&url).header("accept", "application/dns-json").send().await else {
      continue;
    };
    let Ok(body) = res.text().await else { continue };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&body) else { continue };
    let ips: Vec<IpAddr> = json["Answer"]
      .as_array()
      .map(|a| {
        a.iter()
          .filter(|r| r["type"].as_u64() == Some(1))
          .filter_map(|r| r["data"].as_str()?.parse().ok())
          .collect()
      })
      .unwrap_or_default();
    if !ips.is_empty() {
      return Some(ips);
    }
  }
  None
}

/// DoH first (cached five minutes), the system's resolver when no DoH server answers.
async fn resolve(host: &str, port: u16) -> Vec<SocketAddr> {
  let cached = dns_cache()
    .lock()
    .ok()
    .and_then(|c| c.get(host).filter(|(_, t)| t.elapsed() < Duration::from_secs(300)).map(|(ips, _)| ips.clone()));
  let ips = match cached {
    Some(ips) => ips,
    None => match doh(host).await {
      Some(ips) => {
        if let Ok(mut c) = dns_cache().lock() {
          c.insert(host.to_string(), (ips.clone(), Instant::now()));
        }
        ips
      }
      None => tokio::net::lookup_host((host, port)).await.map(|a| a.map(|s| s.ip()).collect()).unwrap_or_default(),
    },
  };
  ips.into_iter().map(|ip| SocketAddr::new(ip, port)).collect()
}

/* ───────────────────────── upstream connections ───────────────────────── */

async fn connect_any(addrs: &[SocketAddr]) -> io::Result<TcpStream> {
  let mut last = io::Error::new(io::ErrorKind::NotFound, "no address");
  for a in addrs.iter().take(3) {
    match timeout(Duration::from_secs(5), TcpStream::connect(*a)).await {
      Ok(Ok(s)) => {
        let _ = s.set_nodelay(true);
        return Ok(s);
      }
      Ok(Err(e)) => last = e,
      Err(_) => last = io::Error::new(io::ErrorKind::TimedOut, "connect timed out"),
    }
  }
  Err(last)
}

async fn connect_direct(host: &str, port: u16) -> io::Result<TcpStream> {
  let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port)).await?.collect();
  connect_any(&addrs).await
}

/// A tunnel to host:port through Bridge's HTTP proxy, or None when Bridge is not running.
async fn connect_bridge(host: &str, port: u16) -> Option<TcpStream> {
  let mut s = timeout(Duration::from_millis(800), TcpStream::connect(BRIDGE)).await.ok()?.ok()?;
  let _ = s.set_nodelay(true);
  let req = format!("CONNECT {host}:{port} HTTP/1.1\r\nHost: {host}:{port}\r\n\r\n");
  s.write_all(req.as_bytes()).await.ok()?;
  let head = timeout(Duration::from_secs(10), read_head(&mut s)).await.ok()?.ok()?;
  let line = String::from_utf8_lossy(&head.0);
  if line.split_whitespace().nth(1) == Some("200") { Some(s) } else { None }
}

pub async fn bridge_running() -> bool {
  timeout(Duration::from_millis(500), TcpStream::connect(BRIDGE)).await.is_ok_and(|r| r.is_ok())
}

/* ───────────────────────── the split ClientHello ───────────────────────── */

/// Reads one whole TLS record (the ClientHello) off the browser's side. None if it is not TLS.
async fn read_client_hello(client: &mut TcpStream, mut have: Vec<u8>) -> io::Result<Option<Vec<u8>>> {
  let mut buf = [0u8; 4096];
  while have.len() < 5 {
    let n = client.read(&mut buf).await?;
    if n == 0 {
      return Ok(None);
    }
    have.extend_from_slice(&buf[..n]);
  }
  if have[0] != 0x16 {
    return Ok(Some(have)); // not a handshake: passed on as it is
  }
  let len = u16::from_be_bytes([have[3], have[4]]) as usize;
  while have.len() < 5 + len {
    let n = client.read(&mut buf).await?;
    if n == 0 {
      return Ok(None);
    }
    have.extend_from_slice(&buf[..n]);
  }
  Ok(Some(have))
}

/// The ClientHello as many small TLS records, each written on its own with a short pause.
async fn send_split(up: &mut TcpStream, hello: &[u8]) -> io::Result<()> {
  if hello.len() < 6 || hello[0] != 0x16 {
    return up.write_all(hello).await;
  }
  let len = u16::from_be_bytes([hello[3], hello[4]]) as usize;
  let body_end = (5 + len).min(hello.len());
  let body = &hello[5..body_end];
  let (major, minor) = (hello[1], hello[2]);
  let mut i = 0usize;
  let mut n = 0usize;
  while i < body.len() {
    let size = 16 + (n * 7) % 25; // 16..40 bytes, never the same twice in a row
    let end = (i + size).min(body.len());
    let mut rec = Vec::with_capacity(5 + end - i);
    rec.extend_from_slice(&[0x16, major, minor]);
    rec.extend_from_slice(&((end - i) as u16).to_be_bytes());
    rec.extend_from_slice(&body[i..end]);
    up.write_all(&rec).await?;
    up.flush().await?;
    sleep(Duration::from_millis(2)).await;
    i = end;
    n += 1;
  }
  // anything the browser already sent after the ClientHello
  if body_end < hello.len() {
    up.write_all(&hello[body_end..]).await?;
  }
  Ok(())
}

/// Sends the split ClientHello and waits for the server's first answer (its ServerHello).
async fn try_split(host: &str, port: u16, hello: &[u8]) -> Option<(TcpStream, Vec<u8>)> {
  let addrs = resolve(host, port).await;
  let mut up = connect_any(&addrs).await.ok()?;
  send_split(&mut up, hello).await.ok()?;
  let mut buf = vec![0u8; 16 * 1024];
  match timeout(Duration::from_secs(6), up.read(&mut buf)).await {
    Ok(Ok(n)) if n > 0 => {
      buf.truncate(n);
      Some((up, buf))
    }
    _ => None,
  }
}

/* ───────────────────────── the proxy ───────────────────────── */

/// Reads an HTTP head (up to the blank line). Returns the head and whatever came after it.
async fn read_head(s: &mut TcpStream) -> io::Result<(Vec<u8>, Vec<u8>)> {
  let mut data = Vec::with_capacity(1024);
  let mut buf = [0u8; 2048];
  loop {
    let n = s.read(&mut buf).await?;
    if n == 0 {
      return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "closed before the request"));
    }
    data.extend_from_slice(&buf[..n]);
    if let Some(p) = data.windows(4).position(|w| w == b"\r\n\r\n") {
      let rest = data.split_off(p + 4);
      return Ok((data, rest));
    }
    if data.len() > 16 * 1024 {
      return Err(io::Error::new(io::ErrorKind::InvalidData, "request head too long"));
    }
  }
}

fn split_host_port(target: &str) -> Option<(String, u16)> {
  let (host, port) = target.rsplit_once(':')?;
  let host = host.trim_start_matches('[').trim_end_matches(']');
  Some((host.to_string(), port.parse().ok()?))
}

const ESTABLISHED: &[u8] = b"HTTP/1.1 200 Connection Established\r\n\r\n";

async fn pipe(mut a: TcpStream, mut b: TcpStream) {
  let _ = tokio::io::copy_bidirectional(&mut a, &mut b).await;
}

async fn handle(mut client: TcpStream, mode: Mode) -> io::Result<()> {
  let _ = client.set_nodelay(true);
  let (head, rest) = read_head(&mut client).await?;
  let line = String::from_utf8_lossy(&head).lines().next().unwrap_or_default().to_string();
  let mut parts = line.split_whitespace();
  let (Some("CONNECT"), Some(target)) = (parts.next(), parts.next()) else {
    client.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await?;
    return Ok(());
  };
  let Some((host, port)) = split_host_port(target) else {
    client.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await?;
    return Ok(());
  };

  let key = youtube_key(&host);

  // not YouTube (or no tricks wanted): a plain tunnel
  let Some(key) = key.filter(|_| mode != Mode::Off) else {
    let mut up = connect_direct(&host, port).await?;
    client.write_all(ESTABLISHED).await?;
    if !rest.is_empty() {
      up.write_all(&rest).await?;
    }
    pipe(client, up).await;
    return Ok(());
  };

  if mode == Mode::Bridge {
    let up = match connect_bridge(&host, port).await {
      Some(up) => {
        note("bridge");
        up
      }
      None => connect_direct(&host, port).await?,
    };
    let mut up = up;
    client.write_all(ESTABLISHED).await?;
    if !rest.is_empty() {
      up.write_all(&rest).await?;
    }
    pipe(client, up).await;
    return Ok(());
  }

  // Auto: take the browser's ClientHello first, then decide how it goes out
  client.write_all(ESTABLISHED).await?;
  let Some(hello) = read_client_hello(&mut client, rest).await? else {
    return Ok(());
  };

  if !is_blocked(key) {
    if let Some((up, first)) = try_split(&host, port, &hello).await {
      set_blocked(key, false);
      note("direct");
      client.write_all(&first).await?;
      pipe(client, up).await;
      return Ok(());
    }
    set_blocked(key, true);
  }

  // no answer that way: Bridge, or the plain network as a last try
  let mut up = match connect_bridge(&host, port).await {
    Some(up) => {
      note("bridge");
      up
    }
    None => match connect_direct(&host, port).await {
      Ok(up) => up,
      Err(e) => {
        note("failed");
        return Err(e);
      }
    },
  };
  up.write_all(&hello).await?;
  pipe(client, up).await;
  Ok(())
}

/// Binds the proxy on a free local port (now, so the window can be told the port) and serves it.
pub fn start(mode: Mode) -> io::Result<u16> {
  let std_listener = std::net::TcpListener::bind("127.0.0.1:0")?;
  std_listener.set_nonblocking(true)?;
  let port = std_listener.local_addr()?.port();
  if let Ok(mut s) = status().lock() {
    s.mode = Some(mode);
    s.port = Some(port);
  }
  tauri::async_runtime::spawn(async move {
    let Ok(listener) = TcpListener::from_std(std_listener) else { return };
    loop {
      let Ok((sock, _)) = listener.accept().await else { continue };
      tauri::async_runtime::spawn(async move {
        let _ = handle(sock, mode).await;
      });
    }
  });
  Ok(port)
}
