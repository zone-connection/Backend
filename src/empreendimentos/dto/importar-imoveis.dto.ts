import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class ImportarImovelItemDto {
  @IsString()
  @MinLength(2, { message: 'Informe o nome do imóvel.' })
  @MaxLength(160)
  nome!: string;

  @IsString()
  @MinLength(3, { message: 'Informe o identificador da construtora.' })
  @MaxLength(20)
  construtora!: string;

  @IsString()
  @MinLength(3, { message: 'Informe o identificador do corretor.' })
  @MaxLength(20)
  corretor!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  cidade?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  endereco?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  tipo?: string;
}

export class ImportarImoveisDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'A planilha não tem imóveis.' })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ImportarImovelItemDto)
  itens!: ImportarImovelItemDto[];
}
