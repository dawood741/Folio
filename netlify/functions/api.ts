import { getConnectionString } from '@netlify/database';
import type { Config, Context } from '@netlify/functions';
import serverless from 'serverless-http';
import { createApp } from '../../server/app';
import { connectHostedDatabase } from '../../server/db';

type GatewayResponse = {
  statusCode: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: string;
  isBase64Encoded: boolean;
};

let handler: ReturnType<typeof serverless> | undefined;

export const config: Config = { path: '/api/*' };

export default async function api(request: Request, context: Context) {
  if (!handler) {
    try {
      connectHostedDatabase(getConnectionString());
    } catch {
      console.error('Could not load the Netlify Database connection.');
      return Response.json({ error: 'Database configuration is unavailable.' }, {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    const origins = [
      context.site.url,
      context.site.name ? 'https://' + context.site.name + '.netlify.app' : undefined,
      process.env.APP_ORIGIN,
      process.env.DEPLOY_URL,
      process.env.DEPLOY_PRIME_URL,
    ].filter((value): value is string => Boolean(value)).map(value => new URL(value).origin);
    handler = serverless(createApp({ production: true, demo: false, secure: true, origins }));
  }

  const url = new URL(request.url);
  const body = request.body ? Buffer.from(await request.arrayBuffer()) : '';
  const result = await handler({
    version: '2.0',
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    headers: Object.fromEntries(request.headers),
    requestContext: { http: { method: request.method, sourceIp: context.ip } },
    body,
    isBase64Encoded: false,
  }, {}) as GatewayResponse;
  const headers = new Headers(result.headers);
  for (const cookie of result.cookies ?? []) headers.append('Set-Cookie', cookie);
  const empty = request.method === 'HEAD' || [204, 205, 304].includes(result.statusCode);
  return new Response(empty ? null : result.isBase64Encoded ? Buffer.from(result.body, 'base64') : result.body, {
    status: result.statusCode,
    headers,
  });
}
