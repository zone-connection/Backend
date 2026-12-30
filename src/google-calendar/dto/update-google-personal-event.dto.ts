import {
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateGooglePersonalEventDto {
  @IsString()
  @MinLength(1, { message: 'Informe um título.' })
  @MaxLength(160)
  titulo!: string;

  @IsISO8601()
  startsAt!: string;

  @IsOptional()
  @IsISO8601()
  endsAt?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  local?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  observacoes?: string | null;
}
