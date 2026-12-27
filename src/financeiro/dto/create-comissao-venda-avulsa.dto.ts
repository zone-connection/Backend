import { FinanceiroComissaoStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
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
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MAX_PARCELAS_COMISSAO } from '../comissao-parcelas.util';
import { ParcelaComissaoDto } from './parcelas-comissao.dto';
import { PremiacaoComissaoDto } from './premiacao-comissao.dto';

function toRequiredInt({ value }: { value: unknown }) {
  if (value === undefined || value === null || value === '') return value;
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return Math.round(n);
}

export class CreateComissaoVendaAvulsaDto extends PremiacaoComissaoDto {
  @IsString()
  @MinLength(2, { message: 'O nome do cliente deve ter ao menos 2 caracteres.' })
  @MaxLength(120)
  clienteNome!: string;

  @Transform(toRequiredInt)
  @IsInt({ message: 'Valor da venda inválido.' })
  @Min(0, { message: 'Informe o valor da venda.' })
  vgv!: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsDateString({}, { message: 'Data da venda inválida.' })
  dataVenda?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsUUID('4', { message: 'Corretor inválido.' })
  corretorId?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsUUID('4', { message: 'Construtora inválida.' })
  construtoraId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsUUID('4', { message: 'Empreendimento inválido.' })
  empreendimentoId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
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

  /** Quando true, cria uma ficha vendida em Documentação. Padrão: não cria. */
  @IsOptional()
  @IsBoolean()
  registrarDocumentacao?: boolean;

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
}
