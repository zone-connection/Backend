import { FinanceiroComissaoStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_PARCELAS_COMISSAO } from '../comissao-parcelas.util';
import { ParcelaComissaoDto } from './parcelas-comissao.dto';
import { PremiacaoComissaoDto } from './premiacao-comissao.dto';
import { FatiaComissaoDto } from './fatia-comissao.dto';
import { ParticipanteVendaDto } from '../../documentacao/dto/participante-venda.dto';

export class CreateComissaoDto extends PremiacaoComissaoDto {
  @IsUUID()
  documentacaoId!: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== '')
  @IsDateString({}, { message: 'Data prevista de recebimento inválida.' })
  dataPrevistaRecebimento?: string;

  @IsOptional()
  @IsBoolean()
  semPrevisao?: boolean;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualImobiliaria!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualTributos!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualIss?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualCorretor!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualGerente!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualCaixa!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualSocios!: number;

  @IsOptional()
  @IsEnum(FinanceiroComissaoStatus)
  status?: FinanceiroComissaoStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacao?: string;

  @IsOptional()
  @IsUUID()
  notaFiscalId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PARCELAS_COMISSAO)
  quantidadeParcelas?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PARCELAS_COMISSAO)
  @ValidateNested({ each: true })
  @Type(() => ParcelaComissaoDto)
  parcelas?: ParcelaComissaoDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FatiaComissaoDto)
  fatias?: FatiaComissaoDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ParticipanteVendaDto)
  participantes?: ParticipanteVendaDto[];
}
