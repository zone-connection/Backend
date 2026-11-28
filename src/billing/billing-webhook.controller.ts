import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { BillingWebhookService } from './billing-webhook.service';

type WebhookBody = {
  action?: string;
  type?: string;
  data?: { id?: string | number };
};

@Controller('billing/webhooks')
export class BillingWebhookController {
  constructor(private readonly webhooks: BillingWebhookService) {}

  @Public()
  @Post('mercadopago')
  @HttpCode(200)
  receive(
    @Req() request: Request,
    @Body() body: WebhookBody,
    @Headers('x-signature') signature: string | undefined,
    @Headers('x-request-id') requestId: string | undefined,
    @Query('data.id') queryDataId: string | undefined,
  ) {
    const dataId = queryDataId || (body.data?.id == null ? '' : String(body.data.id));
    if (!dataId) return { received: true };
    const verdict = this.webhooks.assertSignature({
      dataId,
      requestId,
      signatureHeader: signature,
    });
    if (verdict === 'missing_secret') {
      throw new ServiceUnavailableException('Webhook do Mercado Pago sem segredo configurado.');
    }
    if (verdict !== 'ok') {
      throw new UnauthorizedException('Assinatura do Mercado Pago inválida.');
    }
    this.webhooks.accept({
      body,
      dataId,
      requestId: requestId || request.get('x-request-id') || dataId,
    });
    return { received: true };
  }
}
