import type { INestApplication } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { BEARER_AUTH_SCHEME } from '@dashly/node-kit';
import type { FastifySchema } from 'fastify';
import { registerPhotoParser } from './media/photo-upload.js';

/**
 * Finishes the HTTP app: accepts raw image bodies on the photo upload routes and
 * serves the OpenAPI document at /openapi.json (the gateway combines every
 * service's document into one Swagger UI). Call before `init()`.
 */
export function configureHttpApp(app: NestFastifyApplication, version: string): void {
  registerPhotoParser(app.getHttpAdapter().getInstance());
  const config = new DocumentBuilder()
    .setTitle('Dashly restaurant service')
    .setDescription('Restaurants, menus, opening hours, search and the restaurant order board.')
    .setVersion(version)
    .addBearerAuth({ ...BEARER_AUTH_SCHEME })
    .build();
  const document = SwaggerModule.createDocument(app as INestApplication, config);
  app
    .getHttpAdapter()
    .getInstance()
    .get('/openapi.json', { schema: { hide: true } as FastifySchema }, () =>
      Promise.resolve(document),
    );
}
