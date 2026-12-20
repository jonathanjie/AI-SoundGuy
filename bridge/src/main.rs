mod midi;
mod rpc;
use midi::{db, raw, Transport};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, Read, Write},
    net::Ipv4Addr,
    os::unix::{
        fs::PermissionsExt,
        net::{UnixListener, UnixStream},
    },
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Config {
    source: String,
    destination: String,
    input: u8,
    aux: u8,
    midi_channel: u8,
    confirmed_law: String,
    ip: Option<Ipv4Addr>,
}
impl Config {
    fn validate(&self) -> Result<()> {
        for name in [&self.source, &self.destination] {
            if name.trim() != name
                || name.is_empty()
                || name.len() > 48
                || !name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || " -_".contains(c))
                || ["lr", "mainlr", "main", "leftright"].contains(
                    &name
                        .to_ascii_lowercase()
                        .replace([' ', '-', '_'], "")
                        .as_str(),
                )
            {
                return Err("invalid or reserved alias".into());
            }
        }
        if self.source.eq_ignore_ascii_case(&self.destination)
            || !(1..=48).contains(&self.input)
            || !(1..=12).contains(&self.aux)
            || !(1..=16).contains(&self.midi_channel)
            || self.confirmed_law != "Linear Taper"
            || self.ip.is_some_and(|ip| !ip.is_private())
        {
            return Err("check distinct aliases, input, aux, MIDI channel, private IPv4 and confirmed Linear Taper".into());
        }
        Ok(())
    }
}
#[derive(Clone, Copy)]
struct Change {
    id: u64,
    from: u16,
    to: u16,
    end: Instant,
    undo: bool,
}
fn level(v: u16) -> Value {
    json!({"raw":v,"approx_db":db(v)})
}
impl Change {
    fn view(self) -> Value {
        json!({"id":self.id,"from":level(self.from),"to":level(self.to),"undo":self.undo,"remaining_seconds":self.end.saturating_duration_since(Instant::now()).as_secs()})
    }
}
struct Desk {
    cfg: Config,
    io: Transport,
    armed: bool,
    pending: Option<Change>,
    undo: Option<Change>,
    unknown: Option<Change>,
    counter: u64,
}
impl Desk {
    fn agent(&mut self, v: &Value) -> Result<Value> {
        let a = &v["arguments"];
        let name = v["name"].as_str().unwrap_or("");
        if a["source"] != self.cfg.source
            || a["destination"] != self.cfg.destination
            || a.as_object().map(|o| o.len()) != Some(if name == "propose_send" { 3 } else { 2 })
        {
            return Err("use exact configured aliases and fields".into());
        }
        let mode = if self.cfg.ip.is_some() {
            "ethernet"
        } else {
            "fake"
        };
        match name {
            "read_send" => Ok(
                json!({"mode":mode,"route":self.cfg,"level":level(self.io.read()?),"requires_reconciliation":self.unknown.is_some()}),
            ),
            "propose_send" => {
                if !self.armed || self.unknown.is_some() {
                    return Err("disarmed or reconciliation required".into());
                }
                if self.pending.is_some_and(|c| c.end > Instant::now()) {
                    return Err("another preview is pending".into());
                }
                let target = a["db"].as_i64().ok_or("integer dB required")?;
                let to = raw(target)?;
                let from = self.io.read()?;
                let old = db(from).ok_or("baseline outside recognized Linear Taper points")?;
                if old == target || old.abs_diff(target) > 3 {
                    return Err("change must be 1 to 3 nominal dB".into());
                }
                self.counter += 1;
                let c = Change {
                    id: self.counter,
                    from,
                    to,
                    end: Instant::now() + Duration::from_secs(60),
                    undo: false,
                };
                self.pending = Some(c);
                Ok(json!({"mode":mode,"route":self.cfg,"pending_operator_approval":c.view()}))
            }
            _ => Err("unknown tool".into()),
        }
    }
    fn execute(&mut self, id: u64, undo: bool) -> Result<Value> {
        if !self.armed || self.unknown.is_some() {
            return Err("disarmed or reconciliation required".into());
        }
        let slot = if undo {
            &mut self.undo
        } else {
            &mut self.pending
        };
        if slot.is_none_or(|c| c.id != id) {
            return Err("no matching action".into());
        }
        let c = slot.take().unwrap();
        if Instant::now() >= c.end {
            return Err("expired".into());
        }
        let live = self.io.read()?;
        if live != c.from {
            return Err(format!("stale: live raw {live}, zero writes"));
        }
        if Instant::now() >= c.end {
            return Err("expired during read".into());
        }
        self.pending = None;
        self.undo = None;
        self.unknown = Some(c);
        self.io
            .write(c.to, c.end)
            .map_err(|e| format!("uncertain: {e}; reconcile"))?;
        self.verify()
    }
    fn verify(&mut self) -> Result<Value> {
        let c = self.unknown.ok_or("no uncertain change")?;
        let actual = self
            .io
            .read()
            .map_err(|e| format!("readback failed: {e}; reconcile"))?;
        if actual != c.to {
            return Err(format!(
                "expected {}, observed {actual}. Inspect desk, reconcile or stop",
                c.to
            ));
        }
        self.unknown = None;
        if !c.undo {
            self.undo = Some(Change {
                undo: true,
                from: actual,
                to: c.from,
                end: Instant::now() + Duration::from_secs(60),
                ..c
            });
        }
        Ok(json!({"verified":level(actual),"undo_available":self.undo.map(Change::view)}))
    }
    fn operator(&mut self, line: &str) -> Result<Value> {
        let args: Vec<_> = line.split_whitespace().collect();
        match args.as_slice() {
            ["status"] => Ok(
                json!({"route":self.cfg,"armed":self.armed,"pending":self.pending.map(Change::view),"undo":self.undo.map(Change::view),"uncertain":self.unknown.map(Change::view)}),
            ),
            ["read"] => Ok(level(self.io.read()?)),
            ["arm", "LINEAR", "ISOLATED"] => {
                if db(self.io.read()?) != Some(-20) {
                    return Err("expected -20 dB test point".into());
                }
                self.armed = true;
                Ok(json!("armed"))
            }
            ["disarm"] => {
                self.armed = false;
                self.pending = None;
                self.undo = None;
                Ok(json!("disarmed"))
            }
            ["reject"] => {
                self.pending = None;
                Ok(json!("dismissed"))
            }
            ["approve" | "undo", id] => {
                self.execute(id.parse().map_err(|_| "invalid id")?, args[0] == "undo")
            }
            ["reconcile"] => self.verify(),
            _ => match &mut self.io {
                Transport::Fake {
                    send,
                    lr,
                    writes,
                    lose,
                } => match args.as_slice() {
                    ["fixture"] => Ok(json!({"send":level(*send),"main_lr":*lr,"writes":*writes})),
                    ["move", n] => {
                        *send = raw(n.parse().map_err(|_| "integer required")?)?;
                        Ok(level(*send))
                    }
                    ["lose"] => {
                        *lose = true;
                        Ok(json!("next write will time out"))
                    }
                    ["expire"] => {
                        self.pending.as_mut().ok_or("no pending preview")?.end = Instant::now();
                        Ok(json!("expired"))
                    }
                    _ => Err("invalid command".into()),
                },
                _ => Err("invalid command".into()),
            },
        }
    }
}
fn packet(stream: &UnixStream) -> io::Result<Value> {
    stream.set_read_timeout(Some(Duration::from_secs(8)))?;
    let mut data = Vec::new();
    stream.take(65537).read_to_end(&mut data)?;
    if data.len() > 65536 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(serde_json::from_slice(&data)?)
}
fn run(config: &str, path: &str, live: bool) -> io::Result<()> {
    use std::io::IsTerminal;
    if live && !io::stdin().is_terminal() {
        return Err(io::Error::other("ethernet operator requires a terminal"));
    }
    let cfg: Config = serde_json::from_slice(&std::fs::read(config)?)?;
    if cfg.ip.is_some() != live {
        return Err(io::Error::other("mode and configuration disagree"));
    }
    let transport = Transport::new(&cfg).map_err(io::Error::other)?;
    let listener = UnixListener::bind(path)?;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    let desk = Arc::new(Mutex::new(Desk {
        cfg,
        io: transport,
        armed: !live,
        pending: None,
        undo: None,
        unknown: None,
        counter: {
            let mut seed = [0; 4];
            std::fs::File::open("/dev/urandom")?.read_exact(&mut seed)?;
            (u32::from_ne_bytes(seed) % 900000 + 100000) as u64
        },
    }));
    let worker = desk.clone();
    std::thread::spawn(move || {
        for mut conn in listener.incoming().flatten() {
            if let Ok(req) = packet(&conn) {
                let response = worker.lock().unwrap().agent(&req);
                let _ = conn.set_write_timeout(Some(Duration::from_secs(1)));
                let _ = conn.write_all(json!(response).to_string().as_bytes());
            }
        }
    });
    println!("{}", desk.lock().unwrap().operator("status").unwrap());
    for line in io::stdin().lock().lines() {
        let line = line?;
        if line.trim() == "quit" {
            break;
        }
        let reply = desk
            .lock()
            .unwrap()
            .operator(&line)
            .unwrap_or_else(|e| json!({"error":e}));
        println!("{reply}");
    }
    std::fs::remove_file(Path::new(path))
}
fn main() -> io::Result<()> {
    let args: Vec<_> = std::env::args().collect();
    match args[1..].as_ref() {
        [mode, path] if mode == "mcp" => rpc::serve(path),
        [mode, cfg, path] if mode == "operator" || mode == "ethernet" => {
            run(cfg, path, mode == "ethernet")
        }
        _ => Err(io::Error::other(
            "sq6 operator|ethernet CONFIG SOCKET  or  sq6 mcp SOCKET",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback_ethernet_roundtrip() {
        use std::net::{TcpListener, TcpStream};
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = server.local_addr().unwrap();
        let peer = std::thread::spawn(move || {
            let mut value = [100, 23];
            for step in 0..7 {
                let (mut conn, _): (TcpStream, _) = server.accept().unwrap();
                conn.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                let mut msg = Vec::new();
                if step == 2 || step == 5 {
                    conn.read_to_end(&mut msg).unwrap();
                    value = if step == 2 { [102, 3] } else { [100, 23] };
                    assert_eq!(
                        msg,
                        [176, 99, 68, 176, 98, 28, 176, 6, value[0], 176, 38, value[1]]
                    );
                } else {
                    msg.resize(9, 0);
                    conn.read_exact(&mut msg).unwrap();
                    assert_eq!(msg, [176, 99, 68, 176, 98, 28, 176, 96, 127]);
                    conn.write_all(&[
                        176, 99, 68, 176, 98, 28, 176, 6, value[0], 176, 38, value[1],
                    ])
                    .unwrap();
                }
            }
        });
        let cfg: Config = serde_json::from_str(include_str!("../fixture.json")).unwrap();
        let mut desk = Desk {
            cfg,
            io: Transport::Ethernet {
                addr,
                status: 176,
                param: 68 * 128 + 28,
            },
            armed: true,
            pending: None,
            undo: None,
            unknown: None,
            counter: 0,
        };
        desk.agent(&json!({"name":"propose_send","arguments":{"source":"Test vocal","destination":"Spare aux","db":-18}})).unwrap();
        desk.operator("approve 1").unwrap();
        desk.operator("undo 1").unwrap();
        peer.join().unwrap();
    }
}
