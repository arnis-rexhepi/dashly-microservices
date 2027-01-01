import { applyDecorators, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiPayloadTooLargeResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { MAX_PHOTO_BYTES, PHOTO_UPLOAD_ROUTES } from '@dashly/contracts';
import { AppError } from '@dashly/node-kit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import { ErrorResponseDto } from '../restaurants/dto/restaurant.response.js';
import { PHOTO_CONTENT_TYPES, photoTooLarge } from './photo-rules.js';

const MAX_PHOTO_MB = MAX_PHOTO_BYTES / (1024 * 1024);

/**
 * Routes that take a raw image as the request body. The list lives in the
 * contracts package so the gateway lets the same routes through; keep it in step
 * with the upload routes in the partner controllers.
 */
const UPLOAD_ROUTES = new Set<string>(PHOTO_UPLOAD_ROUTES);

/**
 * Lets the photo upload routes receive the raw body as a Buffer, up to MAX_PHOTO_BYTES.
 * This parser handles every content type that has no parser of its own (JSON
 * keeps its parser and its smaller limit). On an upload route any such body is
 * read, so a GIF, an SVG or an unknown file gets a clear
 * `unsupported_image_type` answer from the photo rules instead of a bare 415.
 * Every other route refuses these bodies with 415.
 */
export function registerPhotoParser(fastify: FastifyInstance): void {
  fastify.addContentTypeParser('*', (request: FastifyRequest, payload: Readable) => {
    // An unknown path answers 404 whatever the body is.
    if (request.is404) return Promise.resolve(undefined);
    if (!UPLOAD_ROUTES.has(request.routeOptions.url ?? '')) {
      return Promise.reject(
        new AppError(
          415,
          'unsupported_media_type',
          'This endpoint does not accept this content type.',
        ),
      );
    }
    if (Number(request.headers['content-length']) > MAX_PHOTO_BYTES) {
      return Promise.reject(photoTooLarge());
    }
    return readAtMost(payload, MAX_PHOTO_BYTES);
  });
}

/** Collects a request body, giving up with 413 as soon as it passes `limit` bytes. */
function readAtMost(stream: Readable, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stop = () => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onError);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        // Stop collecting; the rest of the body is read and thrown away by Node.
        stop();
        reject(photoTooLarge());
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      stop();
      resolve(Buffer.concat(chunks, size));
    };
    const onError = (err: Error) => {
      stop();
      reject(err);
    };
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onError);
  });
}

/** What a photo upload route received. The photo rules decide if it is a usable image. */
export interface PhotoUpload {
  /** A Buffer for image uploads; anything else (a JSON body, nothing) is refused later. */
  bytes: unknown;
  contentType: string | undefined;
}

/** The raw request body and its content type, for the photo upload routes. */
export const UploadedPhoto = createParamDecorator(
  (_data: unknown, context: ExecutionContext): PhotoUpload => {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    return { bytes: request.body, contentType: request.headers['content-type'] };
  },
);

/** OpenAPI docs for a photo upload: a binary body and the photo errors. */
export function ApiPhotoUpload(what: string): MethodDecorator {
  return applyDecorators(
    ApiConsumes(...PHOTO_CONTENT_TYPES),
    ApiBody({
      description: `${what}, as the raw file (JPEG, PNG or WebP, at most ${MAX_PHOTO_MB} MB). It is turned upright, cropped, resized and stored as WebP without its metadata.`,
      schema: { type: 'string', format: 'binary' },
    }),
    ApiPayloadTooLargeResponse({
      type: ErrorResponseDto,
      description: `\`payload_too_large\` over ${MAX_PHOTO_MB} MB`,
    }),
    ApiUnprocessableEntityResponse({
      type: ErrorResponseDto,
      description: '`unsupported_image_type`, `image_too_small` or `image_unreadable`',
    }),
  );
}
