"""Exercise the built binary via actual stdio MCP and a separate terminal process."""
import json
import pathlib
import subprocess
import tempfile
import unittest

BIN = "target/debug/sq6"
PAIR = {"source": "Test vocal", "destination": "Spare aux"}


def line(proc, message):
    proc.stdin.write(message + "\n")
    proc.stdin.flush()
    return json.loads(proc.stdout.readline())


class Flow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.sock = temp.name + "/test.sock"
        self.op = self.start("operator", "fixture.json", self.sock)
        self.assertTrue(json.loads(self.op.stdout.readline())["armed"])
        self.agent = self.start("mcp", self.sock)
        self.assertEqual(self.rpc("initialize", protocolVersion="2025-06-18",
                                  clientInfo={"name": "test", "version": "1"},
                                  capabilities={})["protocolVersion"], "2025-06-18")
        self.agent.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')

    def start(self, *args):
        p = subprocess.Popen([BIN, *args], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, text=True)
        self.addCleanup(p.communicate, timeout=5)
        return p

    def rpc(self, method, **params):
        req = dict(jsonrpc="2.0", id=1, method=method, params=params)
        reply = line(self.agent, json.dumps(req))
        self.assertEqual(reply["id"], 1)
        return reply["result"]

    def call(self, name, error=False, **args):
        r = self.rpc("tools/call", name=name, arguments=PAIR | args)
        self.assertEqual(r["isError"], error, r)
        if not error:
            return json.loads(r["content"][0]["text"])

    def preview(self):
        c = self.call("propose_send", db=-18)["pending_operator_approval"]
        self.assertEqual(line(self.op, "status")["pending"]["id"], c["id"])
        return str(c["id"])

    def test_apply_undo(self):
        before = line(self.op, "fixture")
        self.assertEqual(self.call("read_send")["level"]["approx_db"], -20)
        key = self.preview()
        self.assertEqual(line(self.op, "fixture"), before)
        self.assertEqual(line(self.op, "approve " + key)["verified"]["approx_db"], -18)
        self.assertEqual(self.call("read_send")["level"]["approx_db"], -18)
        self.assertIn("error", line(self.op, "approve " + key))
        self.assertEqual(line(self.op, "undo " + key)["verified"], before["send"])
        self.assertIn("error", line(self.op, "undo " + key))
        self.assertEqual(line(self.op, "fixture"), before | {"writes": 2})

    def test_stale(self):
        key = self.preview()
        line(self.op, "move -21")
        self.assertIn("stale", line(self.op, "approve " + key)["error"])
        self.assertEqual(line(self.op, "fixture")["writes"], 0)

    def test_stale_undo(self):
        key = self.preview()
        line(self.op, "approve " + key)
        line(self.op, "move -21")
        self.assertIn("stale", line(self.op, "undo " + key)["error"])
        self.assertEqual(line(self.op, "fixture")["writes"], 1)

    def test_timeout(self):
        key = self.preview()
        line(self.op, "lose")
        self.assertIn("uncertain", line(self.op, "approve " + key)["error"])
        self.call("propose_send", db=-19, error=True)
        self.assertIn("error", line(self.op, "approve " + key))
        line(self.op, "move -21")
        self.assertIn("error", line(self.op, "reconcile"))
        line(self.op, "move -18")
        self.assertEqual(line(self.op, "reconcile")["verified"]["approx_db"], -18)
        self.assertEqual(line(self.op, "fixture")["writes"], 1)
        self.assertIn("error", line(self.op, "reconcile"))

    def test_expiry(self):
        key = self.preview()
        line(self.op, "expire")
        self.assertIn("expired", line(self.op, "approve " + key)["error"])
        self.assertEqual(line(self.op, "fixture")["writes"], 0)

    def test_surface(self):
        for requested, expected in (("2025-11-25", "2025-11-25"),
                                    ("unknown", "2025-06-18")):
            fresh = self.start("mcp", self.sock)
            reply = line(fresh, json.dumps(dict(jsonrpc="2.0", id=2, method="initialize",
                                                params={"protocolVersion": requested})))
            self.assertEqual(reply["result"]["protocolVersion"], expected)
        self.assertEqual([t["name"] for t in self.rpc("tools/list")["tools"]],
                         ["read_send", "propose_send"])
        for tool in ("approve", "undo", "arm", "reconcile", "move", "write"):
            self.call(tool, error=True)
        for bad in (-24, -25, -15, -20, -18.5, "-18", True):
            self.call("propose_send", db=bad, error=True)
        for bad in (dict(destination="Main LR"), dict(source="test vocal"),
                    dict(aux=5), dict(raw=0)):
            self.call("propose_send", db=-18, error=True, **bad)
        line(self.op, "disarm")
        self.call("propose_send", db=-18, error=True)
        self.assertEqual(line(self.op, "fixture")["writes"], 0)

    def test_config(self):
        base = json.loads(pathlib.Path("fixture.json").read_text())
        cfg = pathlib.Path(self.sock + ".json")
        for change in (dict(confirmed_law="Audio Taper"), dict(input=49), dict(aux=0),
                       dict(midi_channel=17), dict(destination="Main LR"),
                       dict(ip="192.168.1.10"), dict(source="Spare aux")):
            cfg.write_text(json.dumps(base | change))
            r = subprocess.run([BIN, "operator", cfg, self.sock + "x"],
                               input="", text=True, capture_output=True)
            self.assertNotEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
