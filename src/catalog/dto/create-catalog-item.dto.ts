import { CatalogType } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CreateCatalogItemDto {
  @IsEnum(CatalogType, { message: 'Tipo de catálogo inválido.' })
  type!: CatalogType;

  @IsString()
  @MinLength(1, { message: 'Informe um nome.' })
  @MaxLength(80)
  label!: string;

  /** Classes Tailwind das badges (etapas, origens, tags, motivos). */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  color?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsEmail({}, { message: 'Informe um e-mail válido.' })
  @MaxLength(255)
  email?: string | null;
}
