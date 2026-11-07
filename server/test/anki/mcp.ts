// Calls the agent MCP endpoint in-process, the way an agent would.
import { handleMcp } from "../../src/agent/mcp";

async function rpc(secret: string, method: string, params: Record<string, unknown> = {}) {
  const response = await handleMcp(
    new Request("http://test/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return ((await response.json()) as { result: any }).result;
}

export async function callTool(secret: string, name: string, args: Record<string, unknown> = {}) {
  const result = (await rpc(secret, "tools/call", { name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
  return { isError: result.isError ?? false, data: JSON.parse(result.content[0]!.text) as Record<string, any> };
}

export async function toolNames(secret: string): Promise<string[]> {
  const result = (await rpc(secret, "tools/list")) as { tools: Array<{ name: string }> };
  return result.tools.map((tool) => tool.name);
}
