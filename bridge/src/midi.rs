use super::{Config, Result};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

// SQ V1.6, Example Linear Taper Level Values. Deliberately no extrapolation.
const POINTS: [u16; 9] = [
    0x60 * 128 + 0x3b,
    0x61 * 128 + 0x31,
    0x62 * 128 + 0x28,
    0x63 * 128 + 0x1f,
    0x64 * 128 + 0x16,
    0x65 * 128 + 0x0c,
    0x66 * 128 + 3,
    0x66 * 128 + 0x7a,
    0x67 * 128 + 0x70,
];
pub fn raw(db: i64) -> Result<u16> {
    if !(-24..=-16).contains(&db) {
        return Err("integer dB must be -24 through -16".into());
    }
    Ok(POINTS[(db + 24) as usize])
}
pub fn db(v: u16) -> Option<i64> {
    POINTS
        .iter()
        .position(|p| p.abs_diff(v) <= 5)
        .map(|i| i as i64 - 24)
}

pub enum Transport {
    Fake {
        send: u16,
        lr: u16,
        writes: usize,
        lose: bool,
    },
    Ethernet {
        addr: SocketAddr,
        status: u8,
        param: u16,
    },
}
const LIMIT: Duration = Duration::from_secs(2);
fn select(s: u8, p: u16) -> [u8; 6] {
    [s, 99, (p >> 7) as u8, s, 98, (p & 127) as u8]
}
fn frame(s: u8, p: u16, v: Option<u16>) -> Vec<u8> {
    let mut msg = select(s, p).to_vec();
    match v {
        Some(v) => msg.extend([s, 6, (v >> 7) as u8, s, 38, (v & 127) as u8]),
        None => msg.extend([s, 96, 127]),
    }
    msg
}
// Accept only complete explicit-status NRPN responses for this exact address.
// Ignore realtime bytes. Running status or missing data can time out safely.
fn receive(mut stream: TcpStream, s: u8, p: u16) -> Result<u16> {
    let end = Instant::now() + LIMIT;
    let mut buf = [0; 12];
    let prefix = select(s, p);
    for _ in 0..8192 {
        let remaining = end.saturating_duration_since(Instant::now());
        stream
            .set_read_timeout(Some(remaining))
            .map_err(|e| e.to_string())?;
        let mut b = [0];
        stream.read_exact(&mut b).map_err(|e| e.to_string())?;
        if b[0] >= 0xf8 {
            continue;
        }
        buf.rotate_left(1);
        buf[11] = b[0];
        if buf[..6] == prefix
            && buf[6..8] == [s, 6]
            && buf[9..11] == [s, 38]
            && buf[8] < 128
            && buf[11] < 128
        {
            return Ok(buf[8] as u16 * 128 + buf[11] as u16);
        }
    }
    Err("no matching response".into())
}
fn send(addr: SocketAddr, msg: &[u8]) -> Result<TcpStream> {
    let mut stream = TcpStream::connect_timeout(&addr, LIMIT).map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(LIMIT))
        .map_err(|e| e.to_string())?;
    stream.write_all(msg).map_err(|e| e.to_string())?;
    Ok(stream)
}
impl Transport {
    pub fn new(c: &Config) -> Result<Self> {
        c.validate()?;
        Ok(match c.ip {
            None => Self::Fake {
                send: raw(-20)? + 1,
                lr: 15200,
                writes: 0,
                lose: false,
            },
            Some(ip) => Self::Ethernet {
                addr: (ip, 51325).into(),
                status: 0xb0 + c.midi_channel - 1,
                param: 0x40 * 128 + 0x44 + 12 * (c.input as u16 - 1) + c.aux as u16 - 1,
            },
        })
    }
    pub fn read(&self) -> Result<u16> {
        match *self {
            Self::Fake { send, .. } => Ok(send),
            Self::Ethernet {
                addr,
                status,
                param,
            } => receive(send(addr, &frame(status, param, None))?, status, param),
        }
    }
    pub fn write(&mut self, v: u16, end: Instant) -> Result<()> {
        match self {
            Self::Fake {
                send, writes, lose, ..
            } => {
                *send = v;
                *writes += 1;
                if std::mem::take(lose) {
                    return Err("simulated timeout after dispatch".into());
                }
            }
            Self::Ethernet {
                addr,
                status,
                param,
            } => {
                let mut stream = send(*addr, &[])?;
                if Instant::now() >= end {
                    return Err("expired before dispatch".into());
                }
                stream
                    .write_all(&frame(*status, *param, Some(v)))
                    .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn official_address_and_table() {
        let c: Config = serde_json::from_str(include_str!("../fixture.json")).unwrap();
        let c = Config {
            ip: Some("192.168.1.10".parse().unwrap()),
            ..c
        };
        let Transport::Ethernet {
            status: s,
            param: p,
            ..
        } = Transport::new(&c).unwrap()
        else {
            panic!()
        };
        assert_eq!(frame(s, p, None), [176, 99, 68, 176, 98, 28, 176, 96, 127]);
        assert_eq!(
            frame(s, p, Some(raw(-18).unwrap())),
            [176, 99, 68, 176, 98, 28, 176, 6, 102, 176, 38, 3]
        );
        assert_eq!(db(99 * 128 + 73), None);
    }
    #[test]
    fn fragmented_reply() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut tx = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let rx = listener.accept().unwrap().0;
        for p in [8192, 8772] {
            for b in frame(176, p, Some(p)) {
                tx.write_all(&[b, 248]).unwrap();
            }
        }
        assert_eq!(receive(rx, 176, 8772).unwrap(), 8772);
    }
}
