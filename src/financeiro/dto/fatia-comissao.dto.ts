import { Type } from 'class-transformer';
import { IsIn, IsNumber, IsUUID, Max, Min } from 'class-validator';

export class FatiaComissaoDto {
  @IsUUID('4', { message: 'Participante da comissão inválido.' })
  userId!: string;

  @IsIn(['corretor', 'gerente'], { message: 'Papel da comissão inválido.' })
  papel!: 'corretor' | 'gerente';

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentual!: number;
}
