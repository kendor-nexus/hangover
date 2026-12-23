/**
 * The only way of the MCP server to the data: a call of the API with the key of the request
 * (docs/03-arch.md, MCP). `buildApp` hands in a function that runs the call through Fastify, so
 * this folder needs no code of API or storage (F11.2).
 */
export type ApiRequest = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path below the origin, starting with /api/. */
  url: string;
  body?: unknown;
};

export type ApiResponse = { status: number; body: unknown };

/** Runs a request against the API with the header `Authorization` of the MCP request. */
export type ApiCall = (request: ApiRequest & { authorization: string }) => Promise<ApiResponse>;
