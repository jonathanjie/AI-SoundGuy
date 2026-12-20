use super::*;
fn call(path: &str, params: &Value) -> Result<Value> {
    if !matches!(params["name"].as_str(), Some("read_send" | "propose_send")) {
        return Err("unknown tool".into());
    }
    let mut conn = UnixStream::connect(path).map_err(|e| e.to_string())?;
    conn.write_all(params.to_string().as_bytes())
        .and_then(|_| conn.shutdown(std::net::Shutdown::Write))
        .map_err(|e| e.to_string())?;
    serde_json::from_value(packet(&conn).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?
}
fn tools() -> Value {
    let mut schema = json!({"type":"object","additionalProperties":false,"properties":{"source":{"type":"string"},"destination":{"type":"string"}},"required":["source","destination"]});
    let read = json!({"name":"read_send","description":"Read a configured SQ input to aux send by exact aliases. Null dB means unrecognized raw level.","inputSchema":schema});
    schema["properties"]["db"] = json!({"type":"integer","minimum":-24,"maximum":-16});
    schema["required"] = json!(["source", "destination", "db"]);
    json!({"tools":[read,{"name":"propose_send","description":"Preview an absolute send level, 1–3 dB change. Only the operator can apply. Never retry an uncertain change.","inputSchema":schema}]})
}
fn respond(path: &str, r: Value) -> Option<Value> {
    let id = &r["id"];
    let error = |code, message| {
        Some(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}}))
    };
    if r["jsonrpc"] != "2.0" || !r["method"].is_string() {
        return error(-32600, "Invalid Request");
    }
    r.get("id")?;
    let p = &r["params"];
    let result = match r["method"].as_str()? {
        "initialize" => {
            const SUPPORTED: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
            let version = p["protocolVersion"]
                .as_str()
                .filter(|v| SUPPORTED.contains(v))
                .unwrap_or("2025-06-18");
            json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"sq6","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => tools(),
        "tools/call" => {
            let res = call(path, p);
            json!({"isError":res.is_err(),"content":[{"type":"text","text":res.map(|v|v.to_string()).unwrap_or_else(|e|e)}]})
        }
        _ => return error(-32601, "Method not found"),
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}
pub fn serve(path: &str) -> io::Result<()> {
    for line in io::stdin().lock().lines() {
        let response = match serde_json::from_str(&line?) {
            Ok(v) => respond(path, v),
            Err(_) => Some(
                json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}),
            ),
        };
        if let Some(v) = response {
            println!("{v}")
        }
    }
    Ok(())
}
