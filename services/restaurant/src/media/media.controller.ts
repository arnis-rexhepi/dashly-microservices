import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import { AppError } from '@dashly/node-kit';
import type { FastifyReply } from 'fastify';
import { Public } from '../common/auth.js';
import { MEDIA_STORAGE } from '../common/tokens.js';
import { ErrorResponseDto } from '../restaurants/dto/restaurant.response.js';
import { isMediaKey } from './media-key.js';
import type { MediaStorage } from './media-storage.js';

/** Serves uploaded photos to everyone. */
@ApiTags('media')
@Public()
@Controller('media')
export class MediaController {
  constructor(@Inject(MEDIA_STORAGE) private readonly storage: MediaStorage) {}

  /** Returns a stored restaurant or dish photo as WebP. */
  @Get('restaurants/:restaurantId/:file')
  @ApiProduces('image/webp')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  async photo(
    @Param('restaurantId') restaurantId: string,
    @Param('file') file: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const key = `restaurants/${restaurantId}/${file}`;
    // Anything that is not exactly a generated name is simply not found.
    if (!isMediaKey(key)) throw AppError.notFound('Photo');
    const bytes = await this.storage.read(key);
    if (!bytes) throw AppError.notFound('Photo');

    // Set only on success, so a 404 is never cached for a year.
    void reply
      .header('content-type', 'image/webp')
      // A name is never reused for different content, so browsers may keep it for good.
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff');
    return bytes;
  }
}
