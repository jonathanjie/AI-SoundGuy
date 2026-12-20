# SQ-6 · one send under operator control

For the original Allen & Heath SQ-6. The default fixture uses a fictitious Test vocal (input 40) → Spare aux (aux 5). **These are examples, not Jon’s channel map.** One configured pair per process. No audio, general MIDI passthrough, Main LR control, routing, assignments, processing or scenes. Treat Ethernet as experimental until checked on a disconnected desk.

## Run locally

Use a Unix computer with Rust/Cargo (tested with 1.88) and Python 3.10+ for tests. On macOS install Command Line Tools and Rust via rustup if needed. From the bridge directory run

```sh
cargo build --locked
cargo test --locked
python3 tests/acceptance.py
# Optional independent client test
python3 -m venv .venv
.venv/bin/python -m pip install mcp==1.30.0
.venv/bin/python tests/sdk.py
```

First build downloads locked Rust dependencies. Tests use local pipes, Unix sockets, and loopback only. To start the simulated operator terminal run

```sh
umask 077
mkdir -p "$HOME/.sq6"
chmod 700 "$HOME/.sq6"
echo "$PWD/target/debug/sq6" "$HOME/.sq6/desk.sock"
target/debug/sq6 operator fixture.json "$HOME/.sq6/desk.sock"
```

Keep this terminal open. Type `status` for JSON with the route, pending action and seconds remaining. `read` fetches the send. `quit` removes the socket. After a crash, verify the old process is gone and use a fresh socket path. Avoid long Unix socket paths on macOS.

In [Codex MCP configuration](https://developers.openai.com/codex/mcp/) add the following to ~/.codex/config.toml, substituting the two absolute paths printed above. Restart the client. Other stdio MCP clients can launch the same command and arguments.

```toml
[mcp_servers.sq6]
command = "/Users/jon/sq6/target/debug/sq6"
args = ["mcp", "/Users/jon/.sq6/desk.sock"]
```

Ask the agent “Read Test vocal to Spare aux, then propose −18 dB. Stop after preview.” The two tools are `read_send` with {"source":"Test vocal","destination":"Spare aux"} and `propose_send` with the same fields plus "db": -18. Exact case matters. Set your own aliases in a copy of the fixture before startup. Only ASCII letters, digits, internal spaces, underscores and hyphens are supported.

1. In the operator terminal type `fixture` and `status`. Check physical numbers, aliases, old/new raw values and dB. Read the numeric ID here. Type `approve 123456` using that ID within 60 seconds or `reject`. A verified result must show −18. Ask for a fresh agent read.
2. Type `undo 123456` with that same ID within 60 seconds of verification. Check `fixture` for raw 12823, Main LR sentinel 15200 and two writes. The baseline intentionally differs by one count from the nominal −20 point.
3. Request another preview. Type `move -21` before approval. Approval must report stale and the write count must stay unchanged. A move before undo likewise invalidates undo. Use `expire` on a fresh preview to simulate elapsed time.
4. Type `move -20`, request −18 again, then type `lose` and approve. The simulated write arrives but the caller gets a timeout. Inspect `status`, type `reconcile` and check `fixture`. Only one additional write should appear. Reconciliation reads only. An exact match enables undo. Disagreement keeps writes locked. Never repeat the original write to resolve uncertainty.

Only one preview can be pending. A matching operator attempt consumes it even on failure. The next dispatch clears prior undo. `disarm` clears both actions. The fixture commands are unavailable on Ethernet. All state is in memory. After interruption inspect the desk manually before starting a new session. There is no automatic rollback.

## Evidence and compatibility

| Interface | Established from public material | Tested here or still unknown |
| --- | --- | --- |
| [Original SQ V1.6 MIDI](https://support.allen-heath.com/hc/en-gb/articles/47793519540497-SQ-MIDI-Protocol-Firmware-V1-6) | Public wire specification. Get covers mutes, levels, pan/balance and assignments. USB-B and TCP 51325 are bidirectional. No PEQ, gate or compressor parameter map found there. | Rust TCP subset tested against a simulated peer only. Actual firmware, MIDI channel and law unknown. |
| [Companion SQ module](https://github.com/bitfocus/companion-module-allenheath-sq/blob/main/companion/HELP.md) | Open implementation with faders, levels, feedback, assignment and scene functions. | Useful precedent. No EQ/dynamics control identified in its function list. No code copied or module required. |
| [SQ MixPad](https://apps.apple.com/us/app/sq-mixpad/id1257668261) | Input PEQ, gate, compressor, mix GEQ/PEQ/compressor, FX processing, patching and offline show editing. | App capabilities only. No public full MixPad wire specification established. No app inspected at runtime. |
| [SQ Control, guide pp. 16–18](https://www.allen-heath.com/content/uploads/2025/02/SQ_ReferenceGuide_V1_6_0_iss1.pdf#page=16) | Shared, admin-configured widgets include levels, sends, mutes and assignments. | No general EQ/dynamics editor or developer API established by the widget list. |
| [Mixing Station compatibility](https://mixingstation.app/docs/feature-list/) and [desktop APIs](https://mixingstation.app/docs/use-cases/apis/) | Lists SQ support. Desktop REST/WebSocket and OSC include a parameter explorer via the REST interface. | The official desktop 3.3.0 app opened in an isolated test environment and stopped at its license agreement. The agreement was left unaccepted. No SQ profile, API paths, units, limits, control behavior or live compatibility were verified. |
| USB-B and audio | [USB guide](https://support.allen-heath.com/hc/en-gb/articles/45947079593105-SQ-SQ-Drive-and-USB-B) describes the port shared with recording workflows. | No USB adapter in this build. Leave occupied USB-B alone. MIDI carries control data only. Virtual soundcheck is separate. |

The bridge implements the published MIDI message format directly. No disassembly of SQ MixPad or SQ Control is needed for this scope.

For further EQ and dynamics research, the [Mixing Station desktop guide](https://mixingstation.app/docs/platforms/desktop/) describes offline evaluation. With a licensed or otherwise authorized installation, start the original SQ profile offline with no mixer connection. Keep API writes disabled and expose the REST Explorer on localhost only. For one spare aux master, record the PEQ band gain and compressor threshold paths, units, ranges and readback only if the explorer actually exposes them. Even an observed offline mapping would need a separate disconnected bench test before any claim of live support.

## What goes over the wire

See the MIDI reference sections Getting values, Level Parameter Numbers – Inputs to LR (+Groups) and Aux, and Example Linear Taper Level Values. For one-based inputs 1–48 and auxes 1–12, the 14-bit address is 0x40 × 128 + 0x44 + 12 × (input − 1) + aux − 1. Only that address is constructed. Input 40 to aux 5 on MIDI channel 1 uses these hex bytes.

```text
GET       B0 63 44 B0 62 1C B0 60 7F
SET -18   B0 63 44 B0 62 1C B0 06 66 B0 26 03
```

The reference’s worked −20 example gives 63 49 while its Linear Taper table gives 64 16. This build uses the table only, with integer targets −24 through −16 dB and changes of 1–3 nominal dB. It recognizes a baseline within five raw counts of a listed point as approximate. The tolerance is a conservative implementation choice, not a manufacturer guarantee. Otherwise dB is null and proposals fail. Audio Taper is rejected. Configuration is the operator’s assertion of the law, with no automatic discovery. Exact raw equality is required for stale checks and verification. Undo sends the original 14-bit value.

Each TCP request uses a fresh connection, with a two-second connect limit and bounded I/O. A SET is followed by an independent GET. There is no assumed positive write acknowledgement. Response matching requires all four explicit CC statuses and the exact address. Running status, desk rounding, connection limits, asynchronous updates and timing may cause rejection or uncertainty. There are no transaction IDs. Even a matching response cannot prove causality. The final GET before SET reduces the race with another controller but cannot eliminate it.

## First closed rehearsal

- [ ] Before signing in, have the desk administrator confirm that the authorized test account has **no User Scene set to load on login**. Stop if this is unclear. A login can recall a scene. Check the [SQ setup guide](https://support.allen-heath.com/hc/en-gb/articles/45947065818769-SQ-Setup) under user profiles and ganging.
- [ ] In Setup → Ganging, check **all** memberships for the input and bus. Verify that the send, fader, mute, processing, EQ and dynamics controls cannot follow another input or propagate changes elsewhere. Keep other controllers and scene automation out of the test.
- [ ] Trace the spare aux all the way through assignments, tie lines and physical/network patching. It must have no path to the house, any matrix, stream, recording destination or occupied output. An unchanged Main LR fader **does not establish unchanged audio**. Confirm isolation independently before any test. Use synthetic or explicitly authorized rehearsal audio only.
- [ ] Use an original SQ-6 with confirmed V1.6.x firmware. Document the show, save a backup and record original levels. Physically disconnect PA, stream, monitor feeds and other downstream paths. Use a silent spare input and an isolated aux with no groups, gangs, stereo links, scene automation or competing editors affecting the pair. Check Main LR separately on the desk.
- [ ] Confirm physical patch, input number, aux number and that the bus is actually configured as an aux. Verify Utility → General → MIDI mixer channel and **Linear Taper** on the surface before any read. Stop for unknown settings or conflicting workflows. Never switch the law on an active show for this test.
- [ ] Use a private isolated [control network](https://support.allen-heath.com/hc/en-gb/articles/37282561723537-External-Control-integrating-A-H-systems-in-TCP-IP-environments). Verify the desk IP directly. Copy fixture.json to live.json and replace aliases, numbers and channel. Add an "ip" field with the verified private IPv4 string. Keep the operator terminal separate. Close the simulator with quit.
- [ ] Start `target/debug/sq6 ethernet live.json "$HOME/.sq6/desk.sock"`. This mode requires a terminal and starts disarmed. Check status. Manually set −20, −18, then −20 at the desk and compare each `read` to the surface and the expected table points 12822, 13059, 12822. Stop on discrepancies, unexpected traffic or null levels. Check that moving a different send leaves this one unchanged.
- [ ] Only after these checks type `arm LINEAR ISOLATED`. This also checks the −20 point. Preview −18, move to −21 manually, approve and confirm rejection. Return to −20 manually. Preview again and inspect the actual terminal status before approving once. Verify the send and unchanged LR on the desk. Undo promptly and compare exact baseline. Disarm, quit and independently verify all settings before restoring feeds.
- [ ] On timeout or mismatch stop. Use `reconcile` for a fresh read. If unresolved, leave disconnected, inspect and restore manually, then end the session. Never queue or script approvals.

The socket accepts only read and proposal requests. File permissions limit ordinary local access. A model with the operator’s unrestricted shell, terminal or direct network access could bypass this separation. For real isolation use a restricted agent account or sandbox allowed only the bridge connection, with no operator shell, file editing or console network access. This project does not provision that isolation.

## Verification record

See TESTS.txt for captured Linux output. Three Rust tests cover reference bytes, fragmented input with unrelated values, and a full loopback TCP apply/undo. Seven Python tests exercise separate operator and MCP processes, including forbidden commands, bounds, expiry, stale data and uncertainty. An additional Python MCP SDK client exercises initialization through undo. No Mac, installed Codex session, venue network, real console, USB device or audio path was used.
