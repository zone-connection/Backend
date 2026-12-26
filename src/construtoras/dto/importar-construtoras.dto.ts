import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class ImportarConstrutoraItemDto {
  @IsString()
  @MaxLength(120)
  nome!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  cca?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  telefone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  endereco?: string;

  @IsOptional()
  @IsString()
  @MaxLength(9)
  cep?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  viabilizador?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  contato?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  linkBook?: string;
}

export class ImportarConstrutorasDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'A planilha não tem construtoras.' })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ImportarConstrutoraItemDto)
  itens!: ImportarConstrutoraItemDto[];
}
