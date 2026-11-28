import { IsDateString, IsString, MaxLength, MinLength } from 'class-validator';

export class ReleaseAccessDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;

  @IsDateString()
  until!: string;
}
