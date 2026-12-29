import { Type } from 'class-transformer';
import { IsIn, IsNumber, IsUUID, Max, Min } from 'class-validator';

export class ParticipanteVendaDto {
  @IsUUID('4', { message: 'Participante inválido.' })
  userId!: string;

  @IsIn(['corretor', 'gerente'], { message: 'Papel do participante inválido.' })
  papel!: 'corretor' | 'gerente';

  @Type(() => Number)
  @IsNumber()
  @Min(0.0001, { message: 'O percentual de VGV deve ser maior que zero.' })
  @Max(100)
  percentualVgv!: number;
}
