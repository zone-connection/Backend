import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { INTERACTION_TYPES } from './crm-comercial.rules';

const POTENCIAL = ['baixo', 'medio', 'alto'] as const;
const STAGE_KIND = ['aberto', 'convertido', 'perdido'] as const;
const ACTIVITY_STATUS = ['pendente', 'concluida', 'cancelada'] as const;

export class ListCompaniesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  cidade?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  estado?: string;

  @IsOptional()
  @IsIn(POTENCIAL)
  potencial?: (typeof POTENCIAL)[number];

  @IsOptional()
  @IsIn(POTENCIAL)
  interesse?: (typeof POTENCIAL)[number];

  @IsOptional()
  @IsUUID('4')
  sourceId?: string;

  @IsOptional()
  @IsUUID('4')
  stageId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sistema?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  semDecisor?: 'true' | 'false';

  @IsOptional()
  @IsIn(['true', 'false'])
  semProxima?: 'true' | 'false';

  @IsOptional()
  @IsIn(['true', 'false'])
  semRetorno?: 'true' | 'false';

  @IsOptional()
  @IsIn(['true', 'false'])
  perdidas?: 'true' | 'false';

  @IsOptional()
  @IsIn(['potencial', 'nome', 'createdAt'])
  sort?: 'potencial' | 'nome' | 'createdAt';

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class UpsertCompanyDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  nome!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  cnpj?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  cidade?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  estado?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  site?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  whatsapp?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  instagram?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  qtdCorretores?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  sistemaAtual?: string;

  @IsOptional()
  @IsUUID('4')
  sourceId?: string | null;

  @IsOptional()
  @IsIn(POTENCIAL)
  potencial?: (typeof POTENCIAL)[number];

  @IsOptional()
  @IsIn(POTENCIAL)
  interesse?: (typeof POTENCIAL)[number];

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  observacoes?: string;

  @IsOptional()
  @IsUUID('4')
  responsavelId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  semProximaAcao?: string;
}

export class UpsertContactDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  nome!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  cargo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  telefone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  whatsapp?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacoes?: string;

  @IsOptional()
  @IsBoolean()
  principal?: boolean;

  @IsOptional()
  @IsBoolean()
  decisor?: boolean;
}

export class CreateInteractionDto {
  @IsIn(INTERACTION_TYPES)
  tipo!: (typeof INTERACTION_TYPES)[number];

  @IsString()
  @MinLength(2)
  @MaxLength(4000)
  descricao!: string;

  @IsOptional()
  @IsDateString()
  ocorreuEm?: string;

  @IsOptional()
  @IsUUID('4')
  contactId?: string | null;
}

export class CreateObjectionDto {
  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  descricao!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacoes?: string;

  @IsOptional()
  @IsUUID('4')
  typeId?: string | null;

  @IsOptional()
  @IsUUID('4')
  contactId?: string | null;
}

export class MoveOpportunityDto {
  @IsUUID('4')
  stageId!: string;

  @IsOptional()
  @IsUUID('4')
  lossReasonId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  lossNote?: string;

  @IsOptional()
  @IsUUID('4')
  tenantId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  semProximaAcao?: string;
}

export class ListActivitiesQueryDto {
  @IsOptional()
  @IsIn(ACTIVITY_STATUS)
  status?: (typeof ACTIVITY_STATUS)[number];

  @IsOptional()
  @IsUUID('4')
  typeId?: string;

  @IsOptional()
  @IsUUID('4')
  responsavelId?: string;

  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsIn(['hoje', 'atrasada'])
  recorte?: 'hoje' | 'atrasada';

  @IsOptional()
  @IsDateString()
  de?: string;

  @IsOptional()
  @IsDateString()
  ate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class UpsertActivityDto {
  @IsUUID('4')
  companyId!: string;

  @IsUUID('4')
  typeId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  titulo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  descricao?: string;

  @IsDateString()
  data!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  horario?: string;

  @IsOptional()
  @IsUUID('4')
  contactId?: string | null;

  @IsOptional()
  @IsUUID('4')
  responsavelId?: string | null;

  @IsOptional()
  @IsIn(ACTIVITY_STATUS)
  status?: (typeof ACTIVITY_STATUS)[number];
}

export class PeriodQueryDto {
  @IsOptional()
  @IsDateString()
  de?: string;

  @IsOptional()
  @IsDateString()
  ate?: string;
}

export class GoalQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(7)
  periodo?: string;
}

export class UpsertGoalDto {
  @IsString()
  @MinLength(7)
  @MaxLength(7)
  periodo!: string;

  @IsInt()
  @Min(0)
  prospectadas!: number;

  @IsInt()
  @Min(0)
  primeirosContatos!: number;

  @IsInt()
  @Min(0)
  demonstracoes!: number;

  @IsInt()
  @Min(0)
  propostas!: number;

  @IsInt()
  @Min(0)
  convertidos!: number;
}

export class UpsertCatalogDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  nome!: string;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  cor?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  ordem?: number;

  @IsOptional()
  @IsIn(STAGE_KIND)
  kind?: (typeof STAGE_KIND)[number];
}

export class ReorderStagesDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  ids!: string[];
}
