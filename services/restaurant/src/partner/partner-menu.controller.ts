import { Body, Controller, Delete, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '@dashly/node-kit';
import { CurrentUser, Roles } from '../common/auth.js';
import { UuidParam } from '../common/uuid-param.js';
import { ApiPhotoUpload, UploadedPhoto, type PhotoUpload } from '../media/photo-upload.js';
import { ErrorResponseDto } from '../restaurants/dto/restaurant.response.js';
import {
  CreateCategoryDto,
  CreateMenuItemDto,
  MenuCategoryResponseDto,
  MenuItemResponseDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from './dto/menu.dto.js';
import { PartnerMenuService } from './partner-menu.service.js';

/** Menu editing for the partner's own restaurant. */
@ApiTags('partner')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponseDto })
@ApiNotFoundResponse({ type: ErrorResponseDto })
@ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
@Roles('restaurant')
@Controller('partner/menu')
export class PartnerMenuController {
  constructor(private readonly service: PartnerMenuService) {}

  /** Adds a menu category. */
  @Post('categories')
  @HttpCode(201)
  @ApiCreatedResponse({ type: MenuCategoryResponseDto })
  createCategory(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateCategoryDto,
  ): Promise<MenuCategoryResponseDto> {
    return this.service.createCategory(user, body);
  }

  /** Renames or moves a category. */
  @Patch('categories/:id')
  @ApiOkResponse({ type: MenuCategoryResponseDto })
  updateCategory(
    @CurrentUser() user: AuthUser,
    @Param('id', new UuidParam('Menu category')) id: string,
    @Body() body: UpdateCategoryDto,
  ): Promise<MenuCategoryResponseDto> {
    return this.service.updateCategory(user, id, body);
  }

  /** Deletes an empty category. */
  @Delete('categories/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponseDto, description: '`category_not_empty`' })
  deleteCategory(
    @CurrentUser() user: AuthUser,
    @Param('id', new UuidParam('Menu category')) id: string,
  ): Promise<void> {
    return this.service.deleteCategory(user, id);
  }

  /** Adds a dish. */
  @Post('items')
  @HttpCode(201)
  @ApiCreatedResponse({ type: MenuItemResponseDto })
  createItem(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateMenuItemDto,
  ): Promise<MenuItemResponseDto> {
    return this.service.createItem(user, body);
  }

  /** Edits a dish; `available: false` marks it sold out. */
  @Patch('items/:id')
  @ApiOkResponse({ type: MenuItemResponseDto })
  updateItem(
    @CurrentUser() user: AuthUser,
    @Param('id', new UuidParam('Menu item')) id: string,
    @Body() body: UpdateMenuItemDto,
  ): Promise<MenuItemResponseDto> {
    return this.service.updateItem(user, id, body);
  }

  /** Deletes a dish. */
  @Delete('items/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  deleteItem(
    @CurrentUser() user: AuthUser,
    @Param('id', new UuidParam('Menu item')) id: string,
  ): Promise<void> {
    return this.service.deleteItem(user, id);
  }

  /** Uploads a dish photo, replacing the current one. */
  @Post('items/:id/photo')
  @HttpCode(200)
  @ApiPhotoUpload('The dish photo, at least 400×400 pixels; stored cropped to a square')
  @ApiOkResponse({ type: MenuItemResponseDto })
  uploadItemPhoto(
    @CurrentUser() user: AuthUser,
    @Param('id', new UuidParam('Menu item')) id: string,
    @UploadedPhoto() photo: PhotoUpload,
  ): Promise<MenuItemResponseDto> {
    return this.service.setItemPhoto(user, id, photo);
  }

  /** Removes a dish photo. */
  @Delete('items/:id/photo')
  @ApiOkResponse({ type: MenuItemResponseDto })
  removeItemPhoto(
    @CurrentUser() user: AuthUser,
    @Param('id', new UuidParam('Menu item')) id: string,
  ): Promise<MenuItemResponseDto> {
    return this.service.removeItemPhoto(user, id);
  }
}
