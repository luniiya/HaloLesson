import { handleMcp } from "../../src/agent/mcp";

export function rpc(secret: string | null, method: string, params: Record<string, unknown> = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (secret) headers.Authorization = `Bearer ${secret}`;
  return handleMcp(new Request("http://test/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
}

export async function callTool(secret: string, name: string, args: Record<string, unknown> = {}) {
  const response = await rpc(secret, "tools/call", { name, arguments: args });
  const { result } = (await response.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
  return { isError: result.isError ?? false, data: JSON.parse(result.content[0]!.text) as Record<string, any> };
}
