import type { PipeTransform } from '@nestjs/common';
import { AppError } from '@dashly/node-kit';
import { isUUID } from 'class-validator';

/** Checks an id in the path; an id that is not a UUID cannot exist, so the answer is 404. */
export class UuidParam implements PipeTransform<string, string> {
  constructor(private readonly what: string) {}

  transform(value: string): string {
    if (!isUUID(value)) throw AppError.notFound(this.what);
    return value;
  }
}
