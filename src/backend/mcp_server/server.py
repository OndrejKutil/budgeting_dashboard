from mcp.server import MCPServer

server = MCPServer(
    "Budgeting Dashboard"
)

@server.tool()
def ping() -> str:
    return "pong"

    