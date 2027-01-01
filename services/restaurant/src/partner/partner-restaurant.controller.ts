import { Body, Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '@dashly/node-kit';
import { CurrentUser, Roles } from '../common/auth.js';
import { RequestId } from '../common/request-id.js';
import { ApiPhotoUpload, UploadedPhoto, type PhotoUpload } from '../media/photo-upload.js';
import { ErrorResponseDto, PartnerRestaurantDto } from '../restaurants/dto/restaurant.response.js';
import { CreateRestaurantDto, UpdateRestaurantDto } from './dto/restaurant.dto.js';
import { PartnerRestaurantService } from './partner-restaurant.service.js';

/** The partner's own restaurant profile. */
@ApiTags('partner')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponseDto })
@Roles('restaurant')
@Controller('partner/restaurant')
export class PartnerRestaurantController {
  constructor(private readonly service: PartnerRestaurantService) {}

  /** Returns the caller's restaurant with its full menu. */
  @Get()
  @ApiOkResponse({ type: PartnerRestaurantDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: '`restaurant_not_found` before one was created',
  })
  get(@CurrentUser() user: AuthUser): Promise<PartnerRestaurantDto> {
    return this.service.getMine(user);
  }

  /** Creates the caller's restaurant (one per account). */
  @Post()
  @HttpCode(201)
  @ApiCreatedResponse({ type: PartnerRestaurantDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: '`restaurant_exists`' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
  create(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateRestaurantDto,
    @RequestId() requestId: string,
  ): Promise<PartnerRestaurantDto> {
    return this.service.create(user, body, requestId);
  }

  /** Updates the profile, hours, fees or whether new orders are accepted. */
  @Patch()
  @ApiOkResponse({ type: PartnerRestaurantDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
  update(
    @CurrentUser() user: AuthUser,
    @Body() body: UpdateRestaurantDto,
  ): Promise<PartnerRestaurantDto> {
    return this.service.update(user, body);
  }

  /** Uploads the cover photo, replacing the current one. */
  @Post('photo')
  @HttpCode(200)
  @ApiPhotoUpload('The cover photo, at least 800×450 pixels; stored cropped to 16:10')
  @ApiOkResponse({ type: PartnerRestaurantDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  uploadPhoto(
    @CurrentUser() user: AuthUser,
    @UploadedPhoto() photo: PhotoUpload,
  ): Promise<PartnerRestaurantDto> {
    return this.service.setPhoto(user, photo);
  }

  /** Removes the cover photo; the cover colour shows instead. */
  @Delete('photo')
  @ApiOkResponse({ type: PartnerRestaurantDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  removePhoto(@CurrentUser() user: AuthUser): Promise<PartnerRestaurantDto> {
    return this.service.removePhoto(user);
  }
}
