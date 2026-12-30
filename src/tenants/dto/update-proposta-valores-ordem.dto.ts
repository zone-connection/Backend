import { ArrayMaxSize, IsArray, IsString } from 'class-validator';

export class UpdatePropostaValoresOrdemDto {
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  ordem!: string[];
}
