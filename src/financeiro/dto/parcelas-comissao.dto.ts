import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { MAX_PARCELAS_COMISSAO } from "../comissao-parcelas.util";

export class ParcelaComissaoDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentual?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualImobiliaria?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualIss?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualTributos?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualCorretor?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualGerente?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualCaixa?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentualSocios?: number;

  @IsOptional()
  @ValidateIf(
    (_, value) => value !== null && value !== undefined && value !== "",
  )
  @IsDateString({}, { message: "Vencimento da parcela inválido." })
  vencimento?: string;

  @IsOptional()
  @IsBoolean()
  semPrevisao?: boolean;
}

export class ParcelasComissaoDto {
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
