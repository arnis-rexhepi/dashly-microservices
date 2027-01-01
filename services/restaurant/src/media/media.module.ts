import { Module } from '@nestjs/common';
import { MediaController } from './media.controller.js';
import { Photos } from './photos.js';

/** Uploaded photos: storing them for the partner area and serving them to everyone. */
@Module({
  controllers: [MediaController],
  providers: [Photos],
  exports: [Photos],
})
export class MediaModule {}
