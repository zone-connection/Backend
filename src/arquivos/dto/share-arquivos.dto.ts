import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ArquivoVinculoTipo } from '@prisma/client';

export class ZipArquivosDto {
  @IsEnum(ArquivoVinculoTipo)
  entityType: ArquivoVinculoTipo;

  @IsUUID()
  entityId: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  ids?: string[];
}

export class ShareArquivosDto extends ZipArquivosDto {
  @IsEmail()
  email: string;

  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  subject?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  text?: string;
}
