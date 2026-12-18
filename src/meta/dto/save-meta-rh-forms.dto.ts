import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class MetaRhFormItemDto {
  @IsString()
  @MaxLength(80)
  formId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  formName?: string;
}

export class SaveMetaRhFormsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => MetaRhFormItemDto)
  forms!: MetaRhFormItemDto[];
}
