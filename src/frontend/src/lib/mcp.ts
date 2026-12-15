/**
 * The MCP server's address, for AI apps to connect to: the backend's /mcp. The frontend never
 * talks to it itself; it only shows the address so the user can add it as a connector.
 */
export const MCP_SERVER_URL = `${(import.meta.env.VITE_API_BASE_URL || window.location.origin).replace(/\/+$/, '')}/mcp`;

/** Where a signed-in user sets the connector up: the AI assistant section of Profile. */
export const AI_SETUP_PATH = '/dashboard/profile#ai-assistant';

/** The public page about the AI assistant. */
export const AI_PAGE_PATH = '/ai';
