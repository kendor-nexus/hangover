import type { FastifyPluginAsync, RouteOptions } from 'fastify';
import { z, type ZodType } from 'zod';
import { contextOf } from './http.ts';

type Doc = Record<string, unknown>;

const errorSchema = {
  type: 'object',
  properties: { error: { type: 'string' } },
  required: ['error'],
};

function jsonSchema(schema: unknown, io: 'input' | 'output'): Doc {
  const json: Doc = { ...z.toJSONSchema(schema as ZodType, { io, unrepresentable: 'any' }) };
  delete json.$schema;
  return json;
}

/** OpenAPI 3.1 from the zod schemas of the routes, built once on first request (F11.1). */
function openApiDocument(
  routes: readonly RouteOptions[],
  version: string,
  cookieName: string,
): Doc {
  const paths: Record<string, Record<string, Doc>> = {};
  for (const route of routes) {
    if (!route.url.startsWith('/api/') || route.config?.summary === undefined) continue;
    const schema = (route.schema ?? {}) as {
      body?: unknown;
      querystring?: unknown;
      response?: Record<string, unknown>;
    };
    const url = route.url.replace(/:(\w+)/g, '{$1}');
    const query = schema.querystring
      ? (jsonSchema(schema.querystring, 'input') as {
          properties?: Record<string, Doc>;
          required?: string[];
        })
      : {};
    const parameters = [
      ...[...route.url.matchAll(/:(\w+)/g)].map(([, name]) => ({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      })),
      ...Object.entries(query.properties ?? {}).map(([name, property]) => ({
        name,
        in: 'query',
        required: query.required?.includes(name) ?? false,
        schema: property,
      })),
    ];
    const responses: Record<string, Doc> = {};
    const binary = route.config?.binary;
    const download = route.config?.download;
    const defaultResponse = binary === 'response' || download ? {} : { 204: null };
    for (const [status, response] of Object.entries(schema.response ?? defaultResponse)) {
      responses[status] = response
        ? {
            description: 'OK',
            content: { 'application/json': { schema: jsonSchema(response, 'output') } },
          }
        : { description: 'No content' };
    }
    if (binary === 'response') {
      responses[200] = {
        description: 'Picture',
        content: { 'image/*': { schema: { type: 'string', format: 'binary' } } },
      };
    }
    if (download) {
      responses[200] = {
        description: 'File',
        content: { [download]: { schema: { type: 'string', format: 'binary' } } },
      };
    }
    responses.default = {
      description: 'Error',
      content: { 'application/json': { schema: errorSchema } },
    };
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods.filter((m) => m !== 'HEAD')) {
      paths[url] ??= {};
      paths[url][method.toLowerCase()] = {
        summary: route.config.summary,
        ...(route.config.public
          ? { security: [] }
          : route.config.session
            ? { security: [{ session: [] }] }
            : {}),
        ...(parameters.length ? { parameters } : {}),
        ...(binary === 'request'
          ? {
              requestBody: {
                required: true,
                content: { 'image/*': { schema: { type: 'string', format: 'binary' } } },
              },
            }
          : {}),
        ...(schema.body
          ? {
              requestBody: {
                required: true,
                content: { 'application/json': { schema: jsonSchema(schema.body, 'input') } },
              },
            }
          : {}),
        responses,
      };
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'hangover',
      version,
      description:
        'API of hangover. Browsers sign in with the session cookie, an AI with its key as bearer token; a read-only key gets 403 on every change. Errors answer with status and { error }.',
    },
    components: {
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: cookieName },
        key: { type: 'http', scheme: 'bearer', description: 'Key for an AI (F11.3)' },
      },
    },
    security: [{ session: [] }, { key: [] }],
    paths,
  };
}

/** `/api/docs`: the description of all routes registered so far and later (F11.1). */
export const docsRoutes: FastifyPluginAsync<{
  routes: readonly RouteOptions[];
  version: string;
  cookieName: string;
}> = async (app, { routes, version, cookieName }) => {
  let document: Doc | undefined;
  app.get('/docs', async (request) => {
    contextOf(request);
    return (document ??= openApiDocument(routes, version, cookieName));
  });
};
