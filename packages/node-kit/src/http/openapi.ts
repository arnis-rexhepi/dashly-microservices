import { z } from 'zod';

/** The error shape every service returns, for validation and the OpenAPI documents. */
export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
    requestId: z.string().optional(),
  }),
});

export type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** `errorResponseSchema` as plain JSON Schema, for routes that do not use Zod. */
export const errorResponseJsonSchema = withoutDraftLine(
  z.toJSONSchema(errorResponseSchema, { target: 'draft-07' }),
);

/** The OpenAPI security scheme for access tokens from the auth service. */
export const BEARER_AUTH_SCHEME = { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } as const;

/** OpenAPI security requirement for routes that need an access token. */
export const bearerAuth = [{ bearerAuth: [] as string[] }];

// Fastify compiles plain JSON Schemas with its own Ajv settings and the schema ends
// up inside an OpenAPI document, so the `$schema` line Zod adds is left out.
function withoutDraftLine(schema: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...schema };
  delete copy.$schema;
  return copy;
}
