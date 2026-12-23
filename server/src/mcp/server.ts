import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { ApiCall, ApiResponse } from './api.ts';
import { TOOLS, type Tool } from './tools.ts';

export type McpOptions = {
  version: string;
  /** Calls the API with the key of the request (docs/03-arch.md, MCP). */
  api: ApiCall;
};

const INSTRUCTIONS = `hangover organises the yearly men's weekend: weekends with date poll, confirmations, destination finding (shortlist and rounds), program and expenses with balances.
Every tool calls the API of the app as the person of the key, with her rights; a read-only key gets 403 on tools that change something.
A shortlist goes into the preview, where an organizer checks and takes it in the app.
Write titles and texts in the language the weekend already uses; in German without ß.`;

const HINTS: Record<number, string> = {
  401: 'the key is unknown or was deleted',
  403: 'the person of the key lacks the right, or the key may only read',
  404: 'not found, or not visible to the person of the key',
  409: 'the state of the weekend does not allow it now',
};

/** Answer of the API as result of the tool; an error of the API becomes an error of the tool. */
function result({ status, body }: ApiResponse): CallToolResult {
  const text = body === null ? '' : JSON.stringify(body, null, 1);
  if (status < 400) return { content: [{ type: 'text', text: text || 'Done.' }] };
  const hint = HINTS[status] ? ` (${HINTS[status]})` : '';
  return {
    isError: true,
    content: [{ type: 'text', text: `API answered ${status}${hint}: ${text}` }],
  };
}

function register(server: McpServer, tool: Tool, call: ApiCall, authorization: string): void {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.input,
      annotations: { readOnlyHint: tool.readOnly, openWorldHint: false },
    },
    async (args: Record<string, unknown>) =>
      result(await call({ ...tool.request(args), authorization })),
  );
}

/** The request as the transport of the SDK reads it; the body is already parsed by Fastify. */
function webRequest(request: FastifyRequest): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      headers.append(name, item);
    }
  }
  return new Request(`http://${request.host}${request.url}`, { method: 'POST', headers });
}

/**
 * Streamable HTTP under /mcp, without sessions: each request gets its own server and transport and
 * answers in JSON (docs/03-arch.md, MCP). The sign-in hook lets only requests with a valid key in.
 */
export const mcpRoutes: FastifyPluginAsync<McpOptions> = async (app, { version, api }) => {
  app.post('/mcp', async (request, reply) => {
    const server = new McpServer({ name: 'hangover', version }, { instructions: INSTRUCTIONS });
    const authorization = request.headers.authorization ?? '';
    for (const tool of TOOLS) register(server, tool, api, authorization);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(webRequest(request), {
        parsedBody: request.body,
      });
      reply.code(response.status).header('cache-control', 'no-store');
      response.headers.forEach((value, name) => {
        if (name !== 'content-length') reply.header(name, value);
      });
      const text = await response.text();
      return reply.send(text === '' ? undefined : text);
    } finally {
      await server.close();
    }
  });

  // Without sessions there is no stream to open or session to end.
  const notAllowed = { error: 'bad_request' };
  for (const method of ['GET', 'DELETE'] as const) {
    app.route({
      method,
      url: '/mcp',
      handler: async (_request, reply) => reply.code(405).header('allow', 'POST').send(notAllowed),
    });
  }
};
