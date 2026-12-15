from mcp.server.mcpserver import Context, MCPServer

from ..auth import get_mcp_user


def register(mcp: MCPServer) -> None:

    @mcp.tool()
    def whoami(ctx: Context):
        """
        Returns the user_id and email of the currently authenticated user.
        """

        user = get_mcp_user(ctx)
        return {
            "user_id": user.user_id,
            "email": user.email
            }


