import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ParticipanteVendaDto } from './participante-venda.dto';

export class RegistrarVendaFunilDto {
  @IsUUID()
  leadId!: string;

  @IsUUID()
  construtoraId!: string;

  @IsUUID()
  empreendimentoId!: string;

  @IsInt()
  @Min(1)
  vgv!: number;

  /** Data civil yyyy-mm-dd. */
  @IsString()
  @MinLength(10)
  dataVenda!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ParticipanteVendaDto)
  participantes?: ParticipanteVendaDto[];
}
