import { NetError } from './api';

/*
 * Buscadores públicos para asistentes (protocolo MCP): sin clave y accesibles desde el navegador.
 */
export const KIWI = 'https://mcp.kiwi.com';
export const LASTMINUTE = 'https://mcp.lastminute.com/mcp';
export const TRIVAGO = 'https://mcp.trivago.com/mcp';

export interface ToolResult {
  isError?: boolean;
  content?: { type: string; text?: string; data?: string; mimeType?: string }[];
  structuredContent?: Record<string, unknown>;
}

export async function callTool(url: string, who: string, name: string, args: Record<string, unknown>, wait = 45000): Promise<ToolResult> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  let r: Response;
  let text: string;
  try {
    r = await fetch(url, {
      method: 'POST', body, signal: AbortSignal.timeout(wait),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    });
    text = await r.text();
  } catch {
    throw new NetError(navigator.onLine === false ? 'Sin conexión' : `${who} no responde ahora`);
  }
  if (r.status === 429) throw new NetError(`${who} está saturado, prueba en un rato`);
  if (!r.ok) throw new NetError(`${who} respondió con un error (${r.status})`);
  try {
    const reply = readReply(text);
    if (!reply || reply.isError) throw new Error();
    return reply;
  } catch {
    throw new NetError(`${who} ha respondido algo que no se entiende`);
  }
}
/** La respuesta puede llegar como JSON o como un flujo de eventos con el JSON dentro. */
export function readReply(text: string): ToolResult | undefined {
  if (!text.trimStart().startsWith('{')) {
    for (const line of text.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const m = JSON.parse(line.slice(5)) as { result?: ToolResult };
      if (m.result) return m.result;
    }
    return undefined;
  }
  return (JSON.parse(text) as { result?: ToolResult }).result;
}
/** Solo enlaces seguros. */
export const safe = (url: unknown) => (typeof url === 'string' && url.startsWith('https://') ? url : undefined);
