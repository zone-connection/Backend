import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Discador3cService } from './discador-3c.service';

const INTERVALO_MS = 3 * 60 * 1000;

@Injectable()
export class Discador3cPoll implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(Discador3cPoll.name);
  private timer?: ReturnType<typeof setInterval>;
  private rodando = false;

  constructor(private readonly discador: Discador3cService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), INTERVALO_MS);
    this.logger.log('Leitura do discador 3C a cada 3 minutos.');
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.rodando) return;
    this.rodando = true;
    try {
      await this.discador.sincronizarTodas();
    } finally {
      this.rodando = false;
    }
  }
}
