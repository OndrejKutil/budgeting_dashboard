/**
 * The MCP server's address, for AI apps to connect to: the backend's /mcp. The frontend never
 * talks to it itself; it only shows the address so the user can add it as a connector.
 */
export const MCP_SERVER_URL = `${(import.meta.env.VITE_API_BASE_URL || window.location.origin).replace(/\/+$/, '')}/mcp`;
