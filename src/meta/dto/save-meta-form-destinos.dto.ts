import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class MetaFormDestinoItemDto {
  @IsString()
  @MaxLength(80)
  formId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  formName?: string;

  @IsIn(['comercial', 'rh', 'equipe'])
  destino!: 'comercial' | 'rh' | 'equipe';

  @ValidateIf((item: MetaFormDestinoItemDto) => item.destino === 'equipe')
  @IsUUID('4', { message: 'Equipe inválida.' })
  equipeId?: string;
}

export class SaveMetaFormDestinosDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => MetaFormDestinoItemDto)
  forms!: MetaFormDestinoItemDto[];
}
