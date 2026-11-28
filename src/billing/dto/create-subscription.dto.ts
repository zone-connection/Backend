import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { BillingPaymentMethodKind } from '@prisma/client';

export class CreateSubscriptionDto {
  @IsUUID('4')
  tenantId!: string;

  @IsOptional()
  @IsUUID('4')
  planId?: string;

  @IsOptional()
  @IsUUID('4')
  platformContratoId?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  billingAnchorDay!: number;

  @IsDateString()
  firstDueDate!: string;

  @IsEmail()
  payerEmail!: string;

  @IsEnum(BillingPaymentMethodKind)
  paymentMethod!: BillingPaymentMethodKind;
}
