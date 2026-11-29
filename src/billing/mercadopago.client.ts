import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const API = 'https://api.mercadopago.com';

export type MercadoPagoPreapproval = {
  id: string;
  status: string;
  init_point?: string;
  next_payment_date?: string;
  external_reference?: string;
};

export type MercadoPagoAuthorizedPayment = {
  id: string;
  preapproval_id?: string;
  status?: string;
  transaction_amount?: number;
  debit_date?: string;
  external_reference?: string;
  payment?: {
    id?: number | string;
    status?: string;
    status_detail?: string;
  };
};

@Injectable()
export class MercadoPagoClient {
  constructor(private readonly config: ConfigService) {}

  configured(): boolean {
    return Boolean(this.token());
  }

  async createPreapproval(body: Record<string, unknown>): Promise<MercadoPagoPreapproval> {
    return this.request('POST', '/preapproval', body);
  }

  async getPreapproval(id: string): Promise<MercadoPagoPreapproval> {
    return this.request('GET', `/preapproval/${encodeURIComponent(id)}`);
  }

  async updatePreapproval(id: string, body: Record<string, unknown>): Promise<MercadoPagoPreapproval> {
    return this.request('PUT', `/preapproval/${encodeURIComponent(id)}`, body);
  }

  async getAuthorizedPayment(id: string): Promise<MercadoPagoAuthorizedPayment> {
    return this.request('GET', `/authorized_payments/${encodeURIComponent(id)}`);
  }

  private token(): string {
    return this.config.get<string>('MERCADOPAGO_ACCESS_TOKEN')?.trim() ?? '';
  }

  private async request<T>(method: string, path: string, body?: Record<string, unknown>): Promise<T> {
    const token = this.token();
    if (!token) {
      throw new ServiceUnavailableException(
        'MERCADOPAGO_ACCESS_TOKEN não está configurado no backend.',
      );
    }
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    if (!response.ok) {
      let detail = '';
      try {
        const body = JSON.parse(text) as {
          message?: string;
          cause?: Array<{ description?: string; code?: string }>;
        };
        const cause = Array.isArray(body.cause)
          ? body.cause
              .map((item) => item.description || item.code)
              .filter((item): item is string => Boolean(item))
              .join('; ')
          : '';
        detail = [body.message, cause].filter(Boolean).join(': ').slice(0, 240);
      } catch {
        detail = '';
      }
      throw new ServiceUnavailableException(
        detail
          ? `Mercado Pago recusou a assinatura: ${detail}`
          : `Mercado Pago recusou ${method} ${path} (${response.status}).`,
      );
    }
    return JSON.parse(text) as T;
  }
}
