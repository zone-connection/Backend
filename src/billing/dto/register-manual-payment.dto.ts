import { IsDateString, IsOptional } from 'class-validator';

export class RegisterManualPaymentDto {
  @IsOptional()
  @IsDateString()
  paidAt?: string;
}
