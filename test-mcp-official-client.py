"""Connect to the E-Tanya MCP server with the official MCP Python SDK, the same
protocol Amazon Quick uses. Only uses checkQuestion plus a submitQuestion that is
a known duplicate, so nothing new is written to S3."""
import asyncio, json, boto3
import mcp
from mcp import ClientSession

try:
    from mcp.client.streamable_http import streamable_http_client as http_client
except ImportError:
    from mcp.client.streamable_http import streamablehttp_client as http_client

URL = "https://lq1k58qkie.execute-api.ap-southeast-2.amazonaws.com/mcp"
EXISTING = "Berapa peruntukan untuk sektor pendidikan tahun depan?"
NEW = "Apakah status pelaksanaan projek tebatan banjir di Kawasan Klang bagi tahun 2027?"

s3 = boto3.Session(profile_name="parlimen", region_name="ap-southeast-2").client("s3")
count = lambda: len(json.loads(s3.get_object(Bucket="etanya-questions-prod", Key="questions.json")["Body"].read()))


def attr(obj, snake, camel):
    return getattr(obj, snake, None) if hasattr(obj, snake) else getattr(obj, camel, None)


def show(label, r):
    data = attr(r, "structured_content", "structuredContent") or json.loads(r.content[0].text.split("\n", 1)[1])
    print(f"{label}: status={data['status']} similarity={data['similarity']} matchedMp={data['matchedMpName'] or '-'}")
    return data


async def main():
    before = count()
    async with http_client(URL) as streams:
        read, write = streams[0], streams[1]
        async with ClientSession(read, write) as session:
            init = await session.initialize()
            print("initialize OK | protocol", attr(init, "protocol_version", "protocolVersion"),
                  "| server", attr(init, "server_info", "serverInfo").name)
            tools = await session.list_tools()
            print("tools/list OK |", [t.name for t in tools.tools])
            a = show("checkQuestion (soalan sedia ada)", await session.call_tool("checkQuestion", {"question": EXISTING}))
            b = show("checkQuestion (soalan baru)     ", await session.call_tool("checkQuestion", {"question": NEW}))
            c = show("submitQuestion (pendua)          ", await session.call_tool(
                "submitQuestion", {"question": EXISTING, "mpName": "YB Datin Seri Nurul Izzah",
                                   "constituency": "Kawasan Ampang", "questionType": "lisan"}))
    after = count()
    print(f"S3 before={before} after={after}")
    ok = (a["status"] == "duplicate" and b["status"] == "unique" and c["status"] == "duplicate" and before == after)
    print("RESULT:", "PASS" if ok else "FAIL")


asyncio.run(main())
