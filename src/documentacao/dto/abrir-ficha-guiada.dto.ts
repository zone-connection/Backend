import { IsIn, IsOptional, IsString, IsUUID, MinLength, ValidateIf } from 'class-validator';

export class AbrirFichaGuiadaDto {
  @IsUUID()
  leadId!: string;

  @IsString()
  @MinLength(1)
  nome!: string;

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
  @IsUUID('4', { message: 'Imóvel inválido.' })
  imovelId?: string | null;

  @IsString()
  @MinLength(1, { message: 'Informe a fonte.' })
  fonte!: string;

  @IsOptional()
  @IsIn(['lancamento', 'usado'], { message: 'Origem inválida.' })
  origem?: 'lancamento' | 'usado';
}
