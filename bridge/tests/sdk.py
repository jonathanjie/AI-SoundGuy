"""Optional additional end-to-end check with the official Python MCP SDK."""
import asyncio
import json
import tempfile

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def main():
    with tempfile.TemporaryDirectory() as tmp:
        socket = tmp + "/desk"
        binary = "target/debug/sq6"
        op = await asyncio.create_subprocess_exec(
            binary, "operator", "fixture.json", socket,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE)

        async def operator(text):
            op.stdin.write((text + "\n").encode())
            return json.loads(await op.stdout.readline())

        try:
            assert json.loads(await op.stdout.readline())["armed"]
            params = StdioServerParameters(command=binary, args=["mcp", socket])
            async with stdio_client(params) as streams, ClientSession(*streams) as client:
                await client.initialize()
                assert len((await client.list_tools()).tools) == 2
                pair = dict(source="Test vocal", destination="Spare aux")

                async def read():
                    result = await client.call_tool("read_send", pair)
                    return json.loads(result.content[0].text)["level"]

                before = await read()
                assert before["approx_db"] == -20
                proposal = await client.call_tool("propose_send", dict(pair, db=-18))
                assert not proposal.isError
                key = str((await operator("status"))["pending"]["id"])
                assert await read() == before
                assert (await operator("approve " + key))["verified"]["approx_db"] == -18
                assert (await read())["approx_db"] == -18
                assert (await operator("undo " + key))["verified"] == before
                assert await read() == before
                print("Python MCP SDK: read, preview, operator apply, read and undo passed")
        finally:
            op.stdin.close()
            await op.wait()


asyncio.run(main())
